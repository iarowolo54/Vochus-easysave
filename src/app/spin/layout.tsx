import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Spin & Win — Vochus Easy Save',
  description: 'New to Vochus? Spin the wheel for a cash prize, then sign up to claim it.',
}

export default function SpinLayout({ children }: { children: React.ReactNode }) {
  return children
}
