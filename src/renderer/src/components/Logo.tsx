import React from 'react'
import logoUrl from '../../../../assets/logo.svg?url'

/** NX-UTILITAIRE logo: rendered from assets/logo.svg, the same artwork as the application icon. */
export function Logo({ size = 36, className }: { size?: number; className?: string }): JSX.Element {
  return <img src={logoUrl} width={size} height={size} className={className} alt="Logo NX" draggable={false} />
}
