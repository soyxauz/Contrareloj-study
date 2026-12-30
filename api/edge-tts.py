from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse
import asyncio
import json
import os
import re
import sys
import edge_tts

MAX_BODY_BYTES = 65536
MAX_RAW_TEXT_CHARS = 8000
MAX_TTS_CHARS = 5000
MAX_AUDIO_BYTES = 5 * 1024 * 1024
VOICE_PATTERN = re.compile(r'^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9-]+Neural$')
RATE_PATTERN = re.compile(r'^[+-]?\d{1,3}%$')
PITCH_PATTERN = re.compile(r'^[+-]?\d{1,3}Hz$')


def is_allowed_origin(origin: str, req_host: str) -> bool:
    if not origin:
        return True
    try:
        parsed = urlparse(origin)
        host = (parsed.hostname or '').lower()
        is_prod = os.environ.get('VERCEL_ENV') == 'production' or os.environ.get('NODE_ENV') == 'production'
        extra_origins = [o.strip() for o in os.environ.get('ALLOWED_ORIGINS', '').split(',') if o.strip()]
        if origin in extra_origins:
            return True
        if req_host and parsed.netloc == req_host and (parsed.scheme == 'https' or (not is_prod and host in ('localhost', '127.0.0.1'))):
            return True
        if parsed.scheme == 'https':
            if host == 'contrareloj-study-ynjt.vercel.app':
                return True
            if host in ('contrareloj.study', 'www.contrareloj.study'):
                return True
        if not is_prod and parsed.scheme == 'http' and host in ('localhost', '127.0.0.1'):
            return True
    except Exception:
        return False
    return False


def sanitize_tts_text(raw_text: str) -> str:
    text = str(raw_text or '')
    text = re.sub(r'https?://\S+', '', text)
    text = re.sub(r'&nbsp;', ' ', text, flags=re.IGNORECASE)
    text = re.sub(r'&amp;', ' y ', text, flags=re.IGNORECASE)
    text = re.sub(r'\\d?frac\{([^}]*)\}\{([^}]*)\}', r'\1 sobre \2', text)
    text = re.sub(r'\\sqrt\{([^}]*)\}', r'raíz de \1', text)
    text = re.sub(r'\\(?:text|textbf|textit|mathrm|mathbf)\{([^}]*)\}', r'\1', text)
    text = re.sub(r'\\(?:\(|\)|\[|\])', '', text)
    text = re.sub(r'\|+', ', ', text)
    text = re.sub(
        r'(?:&[hH]arr;|&leftrightarrow;|&Leftrightarrow;|\\leftrightarrow\b|<-->|<->|<=>|[↔⇔⟷⟺⇄⇆])',
        ' y ',
        text,
    )
    text = re.sub(
        r'\s*(?:↑|⇑|\\uparrow\b|&uarr;)\s*(?=(?!(?:y|e|o|u|ni|que|pero|con|sin|por|para|en|a|de|al|del)\b)[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]{2,})',
        ' aumento de ',
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(r'\s*(?:↑|⇑|\\uparrow\b|&uarr;)', ' en aumento', text)
    text = re.sub(
        r'\s*(?:↓|⇓|\\downarrow\b|&darr;)\s*(?=(?!(?:y|e|o|u|ni|que|pero|con|sin|por|para|en|a|de|al|del)\b)[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]{2,})',
        ' disminución de ',
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(r'\s*(?:↓|⇓|\\downarrow\b|&darr;)', ' en descenso', text)
    text = re.sub(
        r'\s*(?:&[rRlL]arr;|&(?:right|left)arrow;|&(?:Right|Left)arrow;|\\(?:long)?(?:right|left)arrow\b|\\implies\b|\\mapsto\b|\\to\b|(?:--|==|-|=)>|<--?|[\u2190-\u21FF\u2794-\u27BF\u2B00-\u2B7F])\s*',
        ', ',
        text,
    )
    text = re.sub(
        r'\b(?:rightwards?|leftwards?|upwards?|downwards?|bidirectional|left-right|right|left|up|down)\s+arrow(?!\s+function)\b',
        ', ',
        text,
        flags=re.IGNORECASE,
    )
    text = text.replace('α', ' alfa ').replace('β', ' beta ').replace('γ', ' gamma ')
    text = text.replace('Δ', ' delta ').replace('δ', ' delta ').replace('μ', ' micro ')
    text = re.sub(r'°C\b', ' grados Celsius ', text)
    text = re.sub(r'°F\b', ' grados Fahrenheit ', text)
    text = re.sub(r'CO₂|CO2', 'ce o dos', text)
    text = re.sub(r'H₂O|H2O', 'hache dos o', text)
    text = text.replace('O₂', 'oxígeno molecular').replace('Ca²⁺', 'calcio iónico')
    text = text.replace('×', ' por ').replace('÷', ' dividido entre ')
    text = re.sub(r'\bp\.?\s*ej\.?', 'por ejemplo', text, flags=re.IGNORECASE)
    text = re.sub(r'\bej\.', 'ejemplo', text, flags=re.IGNORECASE)
    text = re.sub(r'\bvs\.', 'frente a', text, flags=re.IGNORECASE)
    text = re.sub(r'\bmg/dL\b', 'miligramos por decilitro', text)
    text = re.sub(r'\bmmHg\b', 'milímetros de mercurio', text)
    text = text.replace('≥', ' mayor o igual que ').replace('>=', ' mayor o igual que ')
    text = text.replace('≤', ' menor o igual que ').replace('<=', ' menor o igual que ')
    text = text.replace('≠', ' diferente de ').replace('≈', ' aproximadamente ').replace('±', ' más o menos ')
    text = re.sub(r'(?<!<)<(?!=)', ' menor que ', text)
    text = re.sub(r'(?<!>)>(?!=)', ' mayor que ', text)
    text = text.replace('&', ' y ')
    text = re.sub(r'[*_#`~[\]$]', '', text)
    text = re.sub(r'\s+([,;:.!?])', r'\1', text)
    text = re.sub(r'([,;:])\s*,+', r'\1', text)
    text = re.sub(r'\s*,\s+(?=(?:y|e|o|u|hacia)\b)', ' ', text, flags=re.IGNORECASE)
    text = re.sub(r'^\s*[,;:\-–—]+\s*', '', text)
    text = re.sub(r'\s*[,;]+\s*$', '', text)
    return re.sub(r'\s{2,}', ' ', text).strip()


class handler(BaseHTTPRequestHandler):
    def _write_cors_headers(self, origin: str, req_host: str):
        self.send_header('Vary', 'Origin')
        self.send_header('X-Content-Type-Options', 'nosniff')
        if origin and is_allowed_origin(origin, req_host):
            self.send_header('Access-Control-Allow-Origin', origin)

    def do_OPTIONS(self):
        origin = (self.headers.get('Origin') or '').strip()
        req_host = (self.headers.get('X-Forwarded-Host') or self.headers.get('Host') or '').split(',')[0].strip()
        if origin and not is_allowed_origin(origin, req_host):
            self.send_response(403)
            self._write_cors_headers(origin, req_host)
            self.end_headers()
            return
        self.send_response(200)
        self._write_cors_headers(origin, req_host)
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        self.end_headers()

    def do_POST(self):
        origin = (self.headers.get('Origin') or '').strip()
        req_host = (self.headers.get('X-Forwarded-Host') or self.headers.get('Host') or '').split(',')[0].strip()
        if origin and not is_allowed_origin(origin, req_host):
            self.send_response(403)
            self.send_header('Content-Type', 'application/json')
            self._write_cors_headers(origin, req_host)
            self.end_headers()
            self.wfile.write(json.dumps({'error': 'Origen no permitido'}).encode('utf-8'))
            return

        try:
            raw_len = (self.headers.get('Content-Length') or '').strip()
            try:
                content_length = int(raw_len)
            except (TypeError, ValueError):
                content_length = -1

            if content_length <= 0:
                self.send_response(400)
                self.send_header('Content-Type', 'application/json')
                self._write_cors_headers(origin, req_host)
                self.end_headers()
                self.wfile.write(json.dumps({'error': 'Content-Length requerido'}).encode('utf-8'))
                return

            if content_length > MAX_BODY_BYTES:
                self.send_response(413)
                self.send_header('Content-Type', 'application/json')
                self._write_cors_headers(origin, req_host)
                self.end_headers()
                self.wfile.write(json.dumps({'error': 'Payload demasiado grande'}).encode('utf-8'))
                return

            body = self.rfile.read(content_length)
            data = json.loads(body.decode('utf-8'))
            if not isinstance(data, dict):
                raise ValueError('Body JSON debe ser un objeto')

            raw_text = str(data.get('text') or '')
            if len(raw_text) > MAX_RAW_TEXT_CHARS:
                self.send_response(400)
                self.send_header('Content-Type', 'application/json')
                self._write_cors_headers(origin, req_host)
                self.end_headers()
                self.wfile.write(json.dumps({'error': 'Texto excede el límite permitido'}).encode('utf-8'))
                return

            text = sanitize_tts_text(raw_text)
            if not text:
                self.send_response(400)
                self.send_header('Content-Type', 'application/json')
                self._write_cors_headers(origin, req_host)
                self.end_headers()
                self.wfile.write(json.dumps({'error': 'Texto vacio para sintesis'}).encode('utf-8'))
                return

            if len(text) > MAX_TTS_CHARS:
                text = text[:MAX_TTS_CHARS]

            voice = str(data.get('voice') or 'es-ES-ElviraNeural').strip()
            if not VOICE_PATTERN.fullmatch(voice):
                self.send_response(400)
                self.send_header('Content-Type', 'application/json')
                self._write_cors_headers(origin, req_host)
                self.end_headers()
                self.wfile.write(json.dumps({'error': 'Voz no válida'}).encode('utf-8'))
                return

            rate = data.get('rate')
            pitch = data.get('pitch')
            kwargs = {}
            if rate is not None and str(rate).strip() != '':
                rate_str = str(rate).strip()
                if not RATE_PATTERN.fullmatch(rate_str):
                    self.send_response(400)
                    self.send_header('Content-Type', 'application/json')
                    self._write_cors_headers(origin, req_host)
                    self.end_headers()
                    self.wfile.write(json.dumps({'error': 'Parámetro rate inválido'}).encode('utf-8'))
                    return
                kwargs['rate'] = rate_str

            if pitch is not None and str(pitch).strip() != '':
                pitch_str = str(pitch).strip()
                if not PITCH_PATTERN.fullmatch(pitch_str):
                    self.send_response(400)
                    self.send_header('Content-Type', 'application/json')
                    self._write_cors_headers(origin, req_host)
                    self.end_headers()
                    self.wfile.write(json.dumps({'error': 'Parámetro pitch inválido'}).encode('utf-8'))
                    return
                kwargs['pitch'] = pitch_str

            async def synth():
                communicate = edge_tts.Communicate(text, voice, **kwargs)
                audio = bytearray()
                async for chunk in communicate.stream():
                    if chunk["type"] == "audio":
                        audio.extend(chunk["data"])
                        if len(audio) > MAX_AUDIO_BYTES:
                            raise ValueError('Audio excede límite de tamaño')
                return bytes(audio)

            audio_data = asyncio.run(asyncio.wait_for(synth(), timeout=20.0))

            if not audio_data:
                raise RuntimeError('No se generaron datos de audio de Azure Neural')

            self.send_response(200)
            self.send_header('Content-Type', 'audio/mpeg')
            self.send_header('Content-Length', str(len(audio_data)))
            self.send_header('Cache-Control', 'no-store')
            self._write_cors_headers(origin, req_host)
            self.end_headers()
            self.wfile.write(audio_data)
        except Exception as e:
            print(f'[edge-tts] error: {repr(e)}', file=sys.stderr)
            self.send_response(500)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self._write_cors_headers(origin, req_host)
            self.end_headers()
            self.wfile.write(json.dumps({'error': 'Error al sintetizar audio'}).encode('utf-8'))
