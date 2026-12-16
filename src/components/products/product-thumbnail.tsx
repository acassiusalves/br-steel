'use client';

import { useState } from 'react';
import { Package } from 'lucide-react';
import { cn } from '@/lib/utils';

type ThumbnailSize = 36 | 40 | 48 | 96;

const SIZES: Record<ThumbnailSize, string> = { 36: 'h-9 w-9', 40: 'h-10 w-10', 48: 'h-12 w-12', 96: 'h-24 w-24' };

function ThumbnailImage({ src, fallbackSrc, size }: { src?: string; fallbackSrc?: string; size: ThumbnailSize }) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [imageSrc, setImageSrc] = useState(src);

  const handleError = () => {
    if (fallbackSrc && imageSrc !== fallbackSrc) {
      setStatus('loading');
      setImageSrc(fallbackSrc);
      return;
    }
    setStatus('failed');
  };

  return (
    <>
      {status !== 'loaded' && <Package className={cn(size === 96 ? 'h-6 w-6' : 'h-4 w-4')} />}
      {imageSrc && status !== 'failed' && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageSrc} alt="" loading="lazy" referrerPolicy="no-referrer" width={size} height={size}
          className={cn('absolute inset-0 h-full w-full', size === 36 || size === 48 ? 'object-contain' : 'object-cover',
            status !== 'loaded' && 'opacity-0')}
          onLoad={() => setStatus('loaded')} onError={handleError} />
      )}
    </>
  );
}

export function ProductThumbnail({ src, fallbackSrc, size = 40, className }: {
  src?: string; fallbackSrc?: string; size?: ThumbnailSize; className?: string;
}) {
  const fallbackUrl = fallbackSrc?.trim() || undefined;
  const imageUrl = src?.trim() || fallbackUrl;
  return (
    <span aria-hidden="true" className={cn(
      'relative flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground',
      SIZES[size], (size === 36 || size === 48) && 'border bg-background', className,
    )}>
      <ThumbnailImage key={JSON.stringify([imageUrl, fallbackUrl])} src={imageUrl} fallbackSrc={fallbackUrl} size={size} />
    </span>
  );
}
