import { MAX_LOCAL_IMAGE_BYTES } from '../image-transform';

export type LocalImageComparison = {
  width: number; height: number; pixels: number; changedPixels: number; changedFraction: number;
  meanAbsoluteChannelDifference: number; maxChannelDifference: number; differenceData?: string;
};
export function validImageComparison(result: LocalImageComparison, difference: boolean): boolean {
  return !!result && Number.isSafeInteger(result.width) && result.width > 0 && result.width <= 4096 &&
    Number.isSafeInteger(result.height) && result.height > 0 && result.height <= 4096 &&
    Number.isSafeInteger(result.pixels) && result.pixels === result.width * result.height && result.pixels <= 12_000_000 &&
    Number.isSafeInteger(result.changedPixels) && result.changedPixels >= 0 && result.changedPixels <= result.pixels &&
    Number.isFinite(result.changedFraction) && Math.abs(result.changedFraction - result.changedPixels / result.pixels) < 1e-9 &&
    Number.isFinite(result.meanAbsoluteChannelDifference) && result.meanAbsoluteChannelDifference >= 0 &&
    result.meanAbsoluteChannelDifference <= 255 && Number.isSafeInteger(result.maxChannelDifference) &&
    result.maxChannelDifference >= 0 && result.maxChannelDifference <= 255 &&
    (difference ? typeof result.differenceData === 'string' && result.differenceData.length <= Math.ceil(MAX_LOCAL_IMAGE_BYTES / 3) * 4 + 32 &&
      /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u.test(result.differenceData) : result.differenceData === undefined);
}
