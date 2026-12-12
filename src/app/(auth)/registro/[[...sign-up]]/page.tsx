import type { Metadata } from 'next';
import { SignUp } from '@clerk/nextjs';

export const metadata: Metadata = { title: 'Crear cuenta' };

export default function SignUpPage() {
  return (
    <div className="page flex justify-center">
      <SignUp />
    </div>
  );
}
