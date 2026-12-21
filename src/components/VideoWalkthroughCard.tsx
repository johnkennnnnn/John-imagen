import { Film, Play, Settings2 } from 'lucide-react';

interface VideoWalkthroughCardProps {
  videoUrl: string;
  videoTitle: string;
  isSuperAdmin: boolean;
  onConfigure?: () => void;
}

function getEmbedInfo(rawUrl: string): { kind: 'iframe' | 'video' | 'none'; src: string } {
  const url = (rawUrl || '').trim();
  if (!url) return { kind: 'none', src: '' };
  if (url.startsWith('javascript:') || url.startsWith('data:')) return { kind: 'none', src: '' };

  // YouTube
  const ytMatch = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{6,})/);
  if (ytMatch) {
    return { kind: 'iframe', src: `https://www.youtube.com/embed/${ytMatch[1]}` };
  }
  // Loom
  const loomMatch = url.match(/loom\.com\/(?:share|embed)\/([a-zA-Z0-9]+)/);
  if (loomMatch) {
    return { kind: 'iframe', src: `https://www.loom.com/embed/${loomMatch[1]}` };
  }
  // Vimeo
  const vimeoMatch = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vimeoMatch) {
    return { kind: 'iframe', src: `https://player.vimeo.com/video/${vimeoMatch[1]}` };
  }
  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(url)) {
    return { kind: 'video', src: url };
  }
  return { kind: 'iframe', src: url };
}

export function VideoWalkthroughCard({
  videoUrl,
  videoTitle,
  isSuperAdmin,
  onConfigure,
}: VideoWalkthroughCardProps) {
  const embed = getEmbedInfo(videoUrl);

  return (
    <section
      id="walkthrough-guide"
      className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-slate-900/60"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            {videoTitle || 'System Guide & Walkthrough'}
          </h2>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
            {isSuperAdmin
              ? 'Reference tour covering users, gateway configuration, key approvals, channels, and analytics.'
              : 'Short walkthrough showing how to manage channels, submit API keys, and monitor Platform Usage.'}
          </p>
        </div>
        {isSuperAdmin && onConfigure && (
          <button
            type="button"
            onClick={onConfigure}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-cyan-500/60 hover:text-cyan-700 dark:border-slate-700 dark:text-slate-200 dark:hover:text-cyan-300"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Update Video URL
          </button>
        )}
      </div>

      {embed.kind === 'video' ? (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-950 dark:border-slate-800">
          <video
            src={embed.src}
            controls
            playsInline
            className="aspect-video w-full bg-black object-contain"
          >
            Your browser does not support video playback.
          </video>
        </div>
      ) : embed.kind === 'iframe' ? (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-950 dark:border-slate-800">
          <iframe
            src={embed.src}
            title={videoTitle || 'System Walkthrough Video'}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            className="aspect-video w-full border-0"
          />
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-gradient-to-br from-slate-100 via-slate-50 to-cyan-50/60 p-8 dark:border-slate-800 dark:from-[#0B1426] dark:via-slate-900 dark:to-cyan-950/30">
          <div className="flex flex-col items-center justify-center py-6 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400">
              <Play className="ml-0.5 h-6 w-6" />
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              No walkthrough video link configured yet
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-slate-600 dark:text-slate-400">
              {isSuperAdmin
                ? 'Paste an MP4, YouTube, Loom, or Vimeo URL in Settings to embed the walkthrough video for every approved member.'
                : 'Your administrator has not published a walkthrough video yet. Check back soon or ask the AI Agent for guided help.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Film className="h-3.5 w-3.5" />
                01. Channels & Bulk Keys
              </span>
              <span aria-hidden="true">·</span>
              <span>02. Key Review Flow</span>
              <span aria-hidden="true">·</span>
              <span>03. Platform Usage Analytics</span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
