/* eslint-disable @next/next/no-img-element -- remote images come from arbitrary, user-selected hosts */
import { Spinner } from "@/components/ui/spinner";
import { getDisplayImageUrl } from "@/lib/visuals/image-url";
import { hostFromUrl } from "./image-labels";
import type { ExternalImage } from "./use-external-image";

export function UrlPanel({
  external: {
    externalUrl,
    externalCaption,
    setExternalCaption,
    externalCredit,
    setExternalCredit,
    externalStatus,
    setExternalStatus,
    externalError,
    setExternalError,
    setExternalDimensions,
    externalIsHttps,
    handleExternalUrlChange,
  },
}: {
  external: ExternalImage;
}) {
  return (
    <div className="space-y-4 max-w-2xl">
      <div>
        <label htmlFor="external-image-url" className="block text-sm font-medium text-slate-700 mb-1">
          Direct image URL
        </label>
        <input
          id="external-image-url"
          type="url"
          value={externalUrl}
          onChange={(e) => handleExternalUrlChange(e.target.value)}
          placeholder="https://example.com/diagram.jpg"
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          spellCheck={false}
        />
        <p className="mt-1 text-xs text-slate-500">
          Use “Copy image address” from Google Images or an educational site. Only direct https:// image links work.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="external-image-caption" className="block text-sm font-medium text-slate-700 mb-1">
            Caption <span className="font-normal text-slate-600">(optional)</span>
          </label>
          <input
            id="external-image-caption"
            type="text"
            value={externalCaption}
            onChange={(e) => setExternalCaption(e.target.value)}
            placeholder="e.g. Gill structure"
            maxLength={200}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <div>
          <label htmlFor="external-image-credit" className="block text-sm font-medium text-slate-700 mb-1">
            Source credit <span className="font-normal text-slate-600">(optional)</span>
          </label>
          <input
            id="external-image-credit"
            type="text"
            value={externalCredit}
            onChange={(e) => setExternalCredit(e.target.value)}
            placeholder={`e.g. ${hostFromUrl(externalUrl || "https://example.com")} / Author name`}
            maxLength={200}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
      </div>

      {externalUrl.trim() && externalIsHttps && (
        <div>
          {externalStatus === "error" ? (
            <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {externalError ??
                "Could not load an image from that URL. Paste a direct image address, not a web page."}
            </div>
          ) : (
            <div className="relative rounded-lg border border-slate-200 bg-slate-50 overflow-hidden min-h-[180px] flex items-center justify-center">
              <img
                src={getDisplayImageUrl(externalUrl.trim())}
                alt="Pasted image preview"
                className="max-h-[320px] w-auto max-w-full object-contain"
                referrerPolicy="no-referrer"
                onLoad={(event) => {
                  const { naturalWidth, naturalHeight } = event.currentTarget;
                  setExternalDimensions(
                    naturalWidth > 0 && naturalHeight > 0
                      ? { width: naturalWidth, height: naturalHeight }
                      : null,
                  );
                  setExternalStatus("ok");
                  setExternalError(null);
                }}
                onError={() => {
                  setExternalStatus("error");
                  setExternalError(
                    "Could not load an image from that URL. Paste a direct image address, not a web page.",
                  );
                }}
              />
              {externalStatus === "loading" && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-50/70">
                  <Spinner className="h-6 w-6" />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {externalUrl.trim() && !externalIsHttps && (
        <p className="text-xs text-amber-700">
          The URL must start with https://.
        </p>
      )}

      <p className="text-xs text-slate-500">
        External images keep the credit you enter. Check that you have permission to reuse the image in teaching material.
      </p>
    </div>
  );
}
