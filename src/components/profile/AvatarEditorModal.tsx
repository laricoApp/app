import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import { Crosshair, ImagePlus, Check, X, ZoomIn, Loader2 } from 'lucide-react';
import { motion } from 'motion/react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { useToast } from '@/components/ui/ToastProvider';
import { getTranslations } from '@/i18n/translations';
import type { Locale } from '@/types';
import styles from './AvatarEditorModal.module.css';

export interface AvatarEditorModalProps {
  initialAvatar?: string;
  locale: Locale;
  saving?: boolean;
  onClose: () => void;
  onSave: (dataUrl: string) => Promise<void> | void;
}

const PREVIEW_SIZE = 220;
const EXPORT_SIZE = 256;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export function AvatarEditorModal({
  initialAvatar,
  locale,
  saving = false,
  onClose,
  onSave
}: AvatarEditorModalProps) {
  const [imageSrc, setImageSrc] = useState<string | null>(initialAvatar ?? null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [naturalSize, setNaturalSize] = useState({ w: 0, h: 0 });

  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0
  });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const t = getTranslations(locale).prefs;
  const { showToast } = useToast();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_TYPES.has(file.type) || file.size > MAX_FILE_BYTES) {
      showToast({ variant: 'error', title: t.avatarInvalidFile });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageSrc(reader.result);
        setZoom(1);
        setOffset({ x: 0, y: 0 });
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!imageSrc) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const limit = PREVIEW_SIZE * 0.75 * zoom;
    setOffset({
      x: Math.max(-limit, Math.min(limit, dragRef.current.origX + dx)),
      y: Math.max(-limit, Math.min(limit, dragRef.current.origY + dy))
    });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleCenter = () => {
    setOffset({ x: 0, y: 0 });
    setZoom(1);
  };

  const handleSave = async () => {
    const img = imgRef.current;
    if (!img || !imageSrc || naturalSize.w === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = EXPORT_SIZE;
    canvas.height = EXPORT_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const ratio = EXPORT_SIZE / PREVIEW_SIZE;
    const baseScale = Math.max(PREVIEW_SIZE / naturalSize.w, PREVIEW_SIZE / naturalSize.h);
    const drawW = naturalSize.w * baseScale * zoom * ratio;
    const drawH = naturalSize.h * baseScale * zoom * ratio;
    const drawX = (EXPORT_SIZE - drawW) / 2 + offset.x * ratio;
    const drawY = (EXPORT_SIZE - drawH) / 2 + offset.y * ratio;

    ctx.clearRect(0, 0, EXPORT_SIZE, EXPORT_SIZE);
    ctx.drawImage(img, drawX, drawY, drawW, drawH);

    const dataUrl = canvas.toDataURL('image/webp', 0.9);
    await onSave(dataUrl);
  };

  const baseScale =
    naturalSize.w > 0 && naturalSize.h > 0
      ? Math.max(PREVIEW_SIZE / naturalSize.w, PREVIEW_SIZE / naturalSize.h)
      : 1;

  return (
    <div
      className={styles.backdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        className={styles.modal}
        role="dialog"
        aria-label={t.avatarEditTitle}
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.18 }}
      >
        <div className={styles.header}>
          <h3 className={styles.title}>{t.avatarEditTitle}</h3>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div
          className={styles.cropStage}
          style={{ width: PREVIEW_SIZE, height: PREVIEW_SIZE }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {imageSrc ? (
            <img
              ref={imgRef}
              src={imageSrc}
              alt="Avatar preview"
              draggable={false}
              className={styles.cropImage}
              onLoad={(e) => {
                setNaturalSize({
                  w: e.currentTarget.naturalWidth,
                  h: e.currentTarget.naturalHeight
                });
              }}
              style={{
                width: naturalSize.w ? naturalSize.w * baseScale : PREVIEW_SIZE,
                height: naturalSize.h ? naturalSize.h * baseScale : PREVIEW_SIZE,
                transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`
              }}
            />
          ) : (
            <button
              type="button"
              className={styles.emptyPrompt}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus size={28} />
              <span>{t.avatarChoose}</span>
            </button>
          )}
          <div className={styles.cropRing} aria-hidden="true" />
        </div>

        <p className={styles.hint}>{t.avatarDragHint}</p>

        <div className={styles.controls}>
          <label className={styles.zoomControl}>
            <ZoomIn size={15} />
            <input
              type="range"
              min={1}
              max={3}
              step={0.05}
              value={zoom}
              disabled={!imageSrc}
              onChange={(e) => setZoom(parseFloat(e.target.value))}
              aria-label={t.avatarZoom}
            />
          </label>

          <button
            type="button"
            className={styles.toolBtn}
            disabled={!imageSrc}
            onClick={handleCenter}
          >
            <Crosshair size={14} />
            <span>{t.avatarCenter}</span>
          </button>

          <button
            type="button"
            className={styles.toolBtn}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus size={14} />
            <span>{t.avatarChoose}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={handleFileChange}
          />
        </div>

        <div className={styles.footer}>
          <Button
            type="button"
            disabled={!imageSrc || saving}
            hoverScale={1.02}
            tapScale={0.97}
            className={styles.saveBtn}
            onClick={() => void handleSave()}
          >
            {saving ? <Loader2 size={16} className={styles.spin} /> : <Check size={16} />}
            <span>{t.avatarSave}</span>
          </Button>
        </div>
      </motion.div>
    </div>
  );
}
