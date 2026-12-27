import { sweatshirt } from "../ink/theme.ts";

/** The face of an employee, or of the CEO, as a small drawing. */
export function Hood({ number, size = 22 }: { number: number; size?: number }) {
  const boss = number === 0;
  return (
    <svg
      className="hood"
      viewBox="0 0 22 24"
      width={size}
      height={(size * 24) / 22}
      aria-hidden="true"
    >
      <path
        d="M11 1.5c5.6 0 8.6 3 8.3 7-.3 4.300-2.300 9.500-4.600 12.600-1 1.300-6.400 1.300-7.400 0C5 18 3 12.800 2.700 8.500 2.400 4.500 5.400 1.500 11 1.500Z"
        fill={boss ? "var(--ink)" : sweatshirt(number)}
        stroke="var(--ink)"
        strokeWidth="1.6"
      />
      {boss ? (
        <path d="m11 17.500 1.600 2.200L11 23l-1.600-3.300Z" fill="var(--accent)" />
      ) : (
        <>
          <ellipse cx="11" cy="11.300" rx="5.200" ry="5.800" fill="var(--ink)" />
          <ellipse cx="9" cy="10.800" rx="1" ry="1.700" fill="var(--paper)" />
          <ellipse cx="13" cy="10.800" rx="1" ry="1.700" fill="var(--paper)" />
        </>
      )}
    </svg>
  );
}
