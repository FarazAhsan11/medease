import { cn } from "@/lib/utils";

type SignatureImageProps = {
  // A short-lived signed link; null shows nothing.
  url: string | null;
  className?: string;
};

// A doctor's signature, dark ink kept readable in dark mode and printed as is.
export function SignatureImage({ url, className }: SignatureImageProps) {
  if (!url) return null;

  return (
    // Signed links expire, so they can't go through the image optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt="Doctor's signature"
      className={cn(
        "h-14 w-auto max-w-48 object-contain object-left dark:invert print:invert-0",
        className,
      )}
    />
  );
}
