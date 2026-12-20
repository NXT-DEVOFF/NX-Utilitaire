import type { NxApi } from '@shared/types'

declare global {
  interface Window {
    nx: NxApi
  }
}

export {}
