import React from 'react'

export function Logo({ size = 36, className }: { size?: number; className?: string }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className={className} aria-label="Logo NX">
      <rect x="1.5" y="1.5" width="45" height="45" rx="13" fill="#18181B" />
      <rect x="2.25" y="2.25" width="43.5" height="43.5" rx="12.4" fill="none" stroke="#FFFFFF" strokeOpacity="0.18" strokeWidth="0.9" />
      <path d="M13.5 33.5V14.5L23.5 33.5V14.5" fill="none" stroke="#FAFAFA" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M28.5 14.5L37.5 33.5M37.5 14.5L28.5 33.5" fill="none" stroke="#FAFAFA" strokeWidth="3.6" strokeLinecap="round" />
    </svg>
  )
}
