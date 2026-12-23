import React from 'react';

interface FlameIconProps {
  className?: string;
}

/**
 * Icono de llama sólido estilo editorial (SF Symbols), optimizado para alta nitidez a 14px+.
 */
export const FlameIcon: React.FC<FlameIconProps> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
  >
    <path
      fill="currentColor"
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12.35 2.2c.42 0 .78.28.88.69.42 1.72 1.56 3.05 2.93 4.35C18.02 9 19.75 10.95 19.75 14a7.75 7.75 0 1 1-15.5 0c0-2.56 1.24-4.66 2.66-6.24a.9.9 0 0 1 1.55.44c.16.8.58 1.5 1.15 1.98-.06-2.85.85-5.6 2.13-7.45.16-.23.38-.53.61-.53Zm-.3 10.35c-1.1 1.15-2.05 2.18-2.05 3.6a2.35 2.35 0 0 0 4.7 0c0-1.1-.45-2.1-1.3-3.05-.36-.4-.78-.75-1.35-.55Z"
    />
  </svg>
);
