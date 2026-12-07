export default function Logo({ size = 32, className = '' }) {
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-[30%] ${className}`}
      style={{
        width: size,
        height: size,
        background: 'linear-gradient(140deg, #3fe0ad, #38bdf8)',
        boxShadow: '0 8px 24px -12px rgba(63,224,173,.7)',
      }}
    >
      <svg viewBox="0 0 24 24" width={size * 0.62} height={size * 0.62} fill="none" aria-hidden="true">
        <path
          d="M9.4 14.6 14.6 9.4M8.6 6.8 7 5.2a3.6 3.6 0 0 0-5.1 5.1l3-3"
          stroke="#070a0e"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M15.4 17.2 17 18.8a3.6 3.6 0 0 0 5.1-5.1l-3 3"
          stroke="#070a0e"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M10.2 3.6a3.6 3.6 0 0 1 5.1 0l1.1 1.1a3.6 3.6 0 0 1 0 5.1l-1.7 1.7"
          stroke="#070a0e"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M13.8 20.4a3.6 3.6 0 0 1-5.1 0l-1.1-1.1a3.6 3.6 0 0 1 0-5.1l1.7-1.7"
          stroke="#070a0e"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}
