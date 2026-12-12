import type { Metadata } from 'next';
import { SignIn } from '@clerk/nextjs';

export const metadata: Metadata = { title: 'Ingresar' };

export default function SignInPage() {
  return (
    <div className="page flex justify-center">
      <SignIn />
    </div>
  );
}
