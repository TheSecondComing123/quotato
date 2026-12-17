// Phosphor 2.1.1, duotone weight (MIT; notice in static/phosphor-LICENSE.txt). Each file is two paths: the
// 0.2-opacity fill, then the line. Only the icons listed here are bundled.

import archive from '@phosphor-icons/core/assets/duotone/archive-duotone.svg?raw';
import article from '@phosphor-icons/core/assets/duotone/article-duotone.svg?raw';
import bookBookmark from '@phosphor-icons/core/assets/duotone/book-bookmark-duotone.svg?raw';
import bookOpenText from '@phosphor-icons/core/assets/duotone/book-open-text-duotone.svg?raw';
import books from '@phosphor-icons/core/assets/duotone/books-duotone.svg?raw';
import caretDown from '@phosphor-icons/core/assets/duotone/caret-down-duotone.svg?raw';
import caretLeft from '@phosphor-icons/core/assets/duotone/caret-left-duotone.svg?raw';
import caretRight from '@phosphor-icons/core/assets/duotone/caret-right-duotone.svg?raw';
import caretUp from '@phosphor-icons/core/assets/duotone/caret-up-duotone.svg?raw';
import checkCircle from '@phosphor-icons/core/assets/duotone/check-circle-duotone.svg?raw';
import check from '@phosphor-icons/core/assets/duotone/check-duotone.svg?raw';
import copy from '@phosphor-icons/core/assets/duotone/copy-duotone.svg?raw';
import dotsThree from '@phosphor-icons/core/assets/duotone/dots-three-duotone.svg?raw';
import downloadSimple from '@phosphor-icons/core/assets/duotone/download-simple-duotone.svg?raw';
import envelope from '@phosphor-icons/core/assets/duotone/envelope-duotone.svg?raw';
import filePdf from '@phosphor-icons/core/assets/duotone/file-pdf-duotone.svg?raw';
import fileText from '@phosphor-icons/core/assets/duotone/file-text-duotone.svg?raw';
import fileX from '@phosphor-icons/core/assets/duotone/file-x-duotone.svg?raw';
import filmStrip from '@phosphor-icons/core/assets/duotone/film-strip-duotone.svg?raw';
import folderOpen from '@phosphor-icons/core/assets/duotone/folder-open-duotone.svg?raw';
import funnelSimple from '@phosphor-icons/core/assets/duotone/funnel-simple-duotone.svg?raw';
import gear from '@phosphor-icons/core/assets/duotone/gear-duotone.svg?raw';
import globeSimple from '@phosphor-icons/core/assets/duotone/globe-simple-duotone.svg?raw';
import hardDrives from '@phosphor-icons/core/assets/duotone/hard-drives-duotone.svg?raw';
import highlighter from '@phosphor-icons/core/assets/duotone/highlighter-duotone.svg?raw';
import house from '@phosphor-icons/core/assets/duotone/house-duotone.svg?raw';
import image from '@phosphor-icons/core/assets/duotone/image-duotone.svg?raw';
import info from '@phosphor-icons/core/assets/duotone/info-duotone.svg?raw';
import lock from '@phosphor-icons/core/assets/duotone/lock-duotone.svg?raw';
import magnifyingGlass from '@phosphor-icons/core/assets/duotone/magnifying-glass-duotone.svg?raw';
import mapTrifold from '@phosphor-icons/core/assets/duotone/map-trifold-duotone.svg?raw';
import megaphone from '@phosphor-icons/core/assets/duotone/megaphone-duotone.svg?raw';
import microphone from '@phosphor-icons/core/assets/duotone/microphone-duotone.svg?raw';
import minus from '@phosphor-icons/core/assets/duotone/minus-duotone.svg?raw';
import newspaper from '@phosphor-icons/core/assets/duotone/newspaper-duotone.svg?raw';
import note from '@phosphor-icons/core/assets/duotone/note-duotone.svg?raw';
import pencilSimple from '@phosphor-icons/core/assets/duotone/pencil-simple-duotone.svg?raw';
import plus from '@phosphor-icons/core/assets/duotone/plus-duotone.svg?raw';
import printer from '@phosphor-icons/core/assets/duotone/printer-duotone.svg?raw';
import quotes from '@phosphor-icons/core/assets/duotone/quotes-duotone.svg?raw';
import scales from '@phosphor-icons/core/assets/duotone/scales-duotone.svg?raw';
import scroll from '@phosphor-icons/core/assets/duotone/scroll-duotone.svg?raw';
import sidebarSimple from '@phosphor-icons/core/assets/duotone/sidebar-simple-duotone.svg?raw';
import slidersHorizontal from '@phosphor-icons/core/assets/duotone/sliders-horizontal-duotone.svg?raw';
import trash from '@phosphor-icons/core/assets/duotone/trash-duotone.svg?raw';
import tray from '@phosphor-icons/core/assets/duotone/tray-duotone.svg?raw';
import uploadSimple from '@phosphor-icons/core/assets/duotone/upload-simple-duotone.svg?raw';
import warning from '@phosphor-icons/core/assets/duotone/warning-duotone.svg?raw';
import x from '@phosphor-icons/core/assets/duotone/x-duotone.svg?raw';

// The duotone fill of these is a square and reads as a checkbox (design system, Iconography).
const NO_FILL = new Set(['plus', 'minus', 'x', 'dots-three', 'check']);

const raw = {
  plus,
  minus,
  x,
  'dots-three': dotsThree,
  copy,
  'magnifying-glass': magnifyingGlass,
  'check-circle': checkCircle,
  check,
  info,
  warning,
  'file-pdf': filePdf,
  quotes,
  'book-open-text': bookOpenText,
  newspaper,
  article,
  'globe-simple': globeSimple,
  highlighter,
  'hard-drives': hardDrives,
  house,
  books,
  note,
  'book-bookmark': bookBookmark,
  'caret-down': caretDown,
  'caret-left': caretLeft,
  'caret-up': caretUp,
  'caret-right': caretRight,
  'funnel-simple': funnelSimple,
  'sliders-horizontal': slidersHorizontal,
  tray,
  'sidebar-simple': sidebarSimple,
  printer,
  gear,
  trash,
  'folder-open': folderOpen,
  'upload-simple': uploadSimple,
  'download-simple': downloadSimple,
  'file-text': fileText,
  microphone,
  'pencil-simple': pencilSimple,
  scales,
  archive,
  envelope,
  'film-strip': filmStrip,
  image,
  lock,
  'file-x': fileX,
  'map-trifold': mapTrifold,
  megaphone,
  scroll,
};

export type IconName = keyof typeof raw;

function parse(name: string, svg: string) {
  const paths = [...svg.matchAll(/<path d="([^"]+)"( opacity="0.2")?\/>/g)];
  const fill = paths.find((p) => p[2])?.[1];
  const line = paths.find((p) => !p[2])?.[1];
  if (paths.length !== 2 || !fill || !line) throw new Error(`icon ${name} isn't a two-path duotone`);
  return { fill: NO_FILL.has(name) ? undefined : fill, line };
}

export const icons = Object.fromEntries(Object.entries(raw).map(([n, svg]) => [n, parse(n, svg)])) as Record<
  IconName,
  { fill?: string; line: string }
>;
