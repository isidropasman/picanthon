import { z } from 'zod';

// Se normaliza la forma, no el contenido: `<script>` se guarda tal cual porque la defensa
// es el escapado de salida. Las regex se arman sin el flag `v` para que el módulo también
// cargue en el bundle del cliente con el target actual de TypeScript.
const STACKED_MARKS = /\p{M}{4,}/u;
const SINGLE_LINE_FORBIDDEN =
  /[\p{C}\p{Zl}\p{Zp}\p{Extended_Pictographic}\u{FE00}-\u{FE0F}\u{20D0}-\u{20FF}\u{1F3FB}-\u{1F3FF}]|(?![\u00B0\u2116])\p{So}/u;
// U+200D queda permitido en multilínea porque lo usan los emojis compuestos.
const MULTI_LINE_FORBIDDEN = /(?![\n\u{200D}])\p{C}|[\p{Zl}\p{Zp}]/u;
const HAS_LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;

type Bounds = { min: number; max: number };

export function singleLine(opts: Bounds) {
  return z
    .string()
    // El tope sobre el crudo va antes del transform: evita normalizar un body de 1 MB.
    .max(opts.max)
    .transform((s) => s.normalize('NFC').replace(/\s+/gu, ' ').trim())
    .pipe(
      z
        .string()
        .min(opts.min)
        .max(opts.max)
        .refine((s) => !SINGLE_LINE_FORBIDDEN.test(s) && !STACKED_MARKS.test(s)),
    );
}

export function multiLine(opts: Bounds) {
  return z
    .string()
    .max(opts.max)
    .transform((s) =>
      s
        .normalize('NFC')
        .replace(/\r\n?|\u2028|\u2029/g, '\n')
        .replace(/[^\S\n]+/gu, ' ')
        .replace(/ ?\n ?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
    )
    .pipe(
      z
        .string()
        .min(opts.min)
        .max(opts.max)
        .refine((s) => !MULTI_LINE_FORBIDDEN.test(s) && !STACKED_MARKS.test(s))
        .refine((s) => HAS_LETTER_OR_NUMBER.test(s)),
    );
}
