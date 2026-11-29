import { useEffect, useState } from 'react';

interface ArtworkImageProps {
  src: string;
  fallbackSrc: string;
  alt: string;
  className?: string;
  loading?: 'lazy' | 'eager';
}

/**
 * Renders episode/series artwork with a single-step fallback so a missing fallback
 * asset can never trigger an infinite `onError` loop, and resets cleanly when `src` changes.
 */
export function ArtworkImage({
  src,
  fallbackSrc,
  alt,
  className,
  loading = 'lazy',
}: ArtworkImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src, fallbackSrc]);

  const effectiveSrc = failed || !src ? fallbackSrc : src;

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      loading={loading}
      className={className}
      onError={() => {
        if (!failed && effectiveSrc !== fallbackSrc) {
          setFailed(true);
        }
      }}
    />
  );
}
