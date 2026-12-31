import Image from "next/image";

import { AuthPattern } from "@/features/auth/components/auth-pattern";

type AuthVisualProps = {
  image?: string;
  title: string;
  description: string;
};

export function AuthVisual({ image, title, description }: AuthVisualProps) {
  return (
    <div className="relative hidden overflow-hidden rounded-3xl bg-linear-to-br from-primary to-brand lg:block">
      {image ? (
        <Image
          src={image}
          alt=""
          fill
          priority
          sizes="50vw"
          className="object-cover object-top opacity-90 mix-blend-luminosity"
        />
      ) : (
        <AuthPattern />
      )}
      <div className="absolute inset-0 bg-linear-to-t from-ink/80 via-ink/10 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 p-8 text-white">
        <p className="max-w-md text-lg leading-relaxed font-medium">{title}</p>
        <p className="mt-2 max-w-md text-sm text-white/80">{description}</p>
      </div>
    </div>
  );
}
