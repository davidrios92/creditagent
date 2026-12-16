import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Credit Agent Desk — AI credit analysis demo',
  description: 'AI agents that analyze credit files, with a delivery layer (guardrails, QA, evals) that proves they got it right.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
