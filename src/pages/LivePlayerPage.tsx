import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Hls from 'hls.js';
import shaka from 'shaka-player';
import {
  ArrowLeft,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { fetchScheduleDetails } from '../lib/api';
import {
  appendSignedQuery,
  createPlayerShield,
  extractSignedQuery,
  normalizeStreamUrl,
} from '../lib/playerShield';

interface QualityOption {
  id: number | 'auto';
  label: string;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || Number.isNaN(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function extractYouTubeId(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.hostname === 'youtu.be') return u.pathname.slice(1);
    const v = u.searchParams.get('v');
    if (v && v.length === 11) return v;
    const m = u.pathname.match(/\/(embed|v|shorts)\/([a-zA-Z0-9_-]{11})/);
    if (m?.[2]) return m[2];
  } catch {
    // Ignore malformed URL
  }
  return '';
}

export function LivePlayerPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const batchId = searchParams.get('batchId') || '';
  const subjectId = searchParams.get('SubjectId') || searchParams.get('subjectId') || '';
  const childId = searchParams.get('ChildId') || searchParams.get('childId') || '';
  const topicId = searchParams.get('topicId') || '';
  const queryVideoId = searchParams.get('videoId') || '';
  const queryVideoUrl = searchParams.get('videoUrl') || '';

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const shakaRef = useRef<shaka.Player | null>(null);
  const signedQueryRef = useRef<string>('');
  const hideControlsTimerRef = useRef<number | null>(null);
  const signatureRefreshTimerRef = useRef<number | null>(null);

  const [loading, setLoading] = useState(true);
  const [statusText, setStatusText] = useState('Connecting to live stream...');
  const [error, setError] = useState('');
  const [title, setTitle] = useState('Live Class');
  const [reloadNonce, setReloadNonce] = useState(0);

  const [streamKind, setStreamKind] = useState<'hls' | 'dash' | 'youtube' | null>(null);
  const [streamUrl, setStreamUrl] = useState('');
  const [clearKeys, setClearKeys] = useState<Record<string, string> | null>(null);

  // Player controls state
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [atLiveEdge, setAtLiveEdge] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);

  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [selectedQuality, setSelectedQuality] = useState<number | 'auto'>('auto');
  const [speed, setSpeed] = useState(1);
  const [settingsTab, setSettingsTab] = useState<'closed' | 'menu' | 'speed' | 'quality'>('closed');

  const goBackToBatch = useCallback(() => {
    if (batchId) {
      navigate(`/study/batches/${encodeURIComponent(batchId)}?tab=live`);
    } else {
      navigate('/study/batches');
    }
  }, [batchId, navigate]);

  const scheduleControlsHide = useCallback(() => {
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
    }
    setShowControls(true);
    hideControlsTimerRef.current = window.setTimeout(() => {
      setShowControls(false);
      setSettingsTab('closed');
    }, 3500);
  }, []);

  const fetchStreamUrl = useCallback(
    async (overrideVideoId?: string, overrideVideoUrl?: string) => {
      const shield = await createPlayerShield(batchId, childId);
      const qs = new URLSearchParams({
        batchId,
        subjectId,
        childId,
        topicId,
      });
      if (overrideVideoId) qs.set('videoId', overrideVideoId);
      if (overrideVideoUrl) qs.set('videoUrl', overrideVideoUrl);

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 60000);
      try {
        const res = await fetch(`/api/get-video-url?${qs.toString()}`, {
          headers: shield.headers,
          credentials: 'include',
          signal: controller.signal,
        });
        window.clearTimeout(timeoutId);

        if (res.status === 403) {
          const body = await res.json().catch(() => null);
          if (body?.needsVerification) {
            const redirectTo = encodeURIComponent(window.location.pathname + window.location.search);
            window.location.assign(
              `/key-generate?batchId=${encodeURIComponent(batchId)}&redirectTo=${redirectTo}`
            );
            return null;
          }
          throw new Error(body?.message || 'Batch verification required. Please retry.');
        }

        if (res.status === 429) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.message || 'Too many requests. Please try again in a moment.');
        }

        if (!res.ok) {
          throw new Error('Unable to reach video stream servers. Please try again.');
        }

        const rawJson = await res.json();
        return await shield.decrypt(rawJson);
      } finally {
        window.clearTimeout(timeoutId);
      }
    },
    [batchId, childId, subjectId, topicId]
  );

  // Resolve initial video stream + metadata
  useEffect(() => {
    if (!batchId || !subjectId || !childId) {
      setError('Missing required lecture parameters.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      setStatusText('Loading live lecture...');

      let resolvedVideoId = queryVideoId;
      let resolvedVideoUrl = queryVideoUrl;
      let urlType = '';

      // Fetch schedule metadata in parallel (non-fatal) for title + YouTube/fallback videoId
      const schedulePromise = fetchScheduleDetails(batchId, subjectId, childId).catch(() => null);

      try {
        let streamRes = await fetchStreamUrl(resolvedVideoId, resolvedVideoUrl);
        if (cancelled || !streamRes) return;

        // If first call without videoId/videoUrl didn't return a playable URL, check Schedule metadata
        if (!streamRes.success || !(streamRes.data?.url || streamRes.data?.streamUrl)) {
          const sched = await schedulePromise;
          if (cancelled) return;
          const sData = sched?.data;
          if (sData?.topic) setTitle(String(sData.topic));
          urlType = String(sData?.urlType || '').toLowerCase();
          if (urlType === 'youtube' && sData?.url) {
            setStreamKind('youtube');
            setStreamUrl(String(sData.url));
            setLoading(false);
            return;
          }
          const sVid = String(sData?.videoDetails?._id || sData?.videoDetails?.id || '');
          const sUrl = String(sData?.url || '');
          if (sVid || sUrl) {
            resolvedVideoId = sVid;
            resolvedVideoUrl = sUrl;
            const retryRes = await fetchStreamUrl(sVid, sUrl);
            if (cancelled || !retryRes) return;
            if (retryRes.success && (retryRes.data?.url || retryRes.data?.streamUrl)) {
              streamRes = retryRes;
            }
          }
        } else {
          void schedulePromise.then((sched) => {
            if (!cancelled && sched?.data?.topic) {
              setTitle(String(sched.data.topic));
            }
          });
        }

        const rawStreamUrl = streamRes.data?.streamUrl || streamRes.data?.url || '';
        if (!streamRes.success || !rawStreamUrl) {
          throw new Error(
            streamRes.message ||
              'This live stream has not started yet or servers are temporarily busy.'
          );
        }

        const cleanUrl = normalizeStreamUrl(rawStreamUrl);
        const signedQ = extractSignedQuery(
          cleanUrl,
          streamRes.data?.signedUrlQuery,
          streamRes.data?.signedUrl
        );
        signedQueryRef.current = signedQ;

        if (streamRes.topic || streamRes.data?.topic) {
          setTitle(String(streamRes.topic || streamRes.data?.topic));
        }

        // Wait for Pimaxer HLS decryption key if hosted on pimaxer.in
        if (
          cleanUrl.includes('pimaxer.in') ||
          cleanUrl.includes('streama.pimaxer.in') ||
          streamRes.isPimaxer ||
          streamRes.data?.isPimaxer
        ) {
          setStatusText('Authorizing stream key...');
          const vid = streamRes.vid || streamRes.data?.vid || resolvedVideoId || childId;
          const domain = streamRes.pimaxerProxyDomain || streamRes.data?.pimaxerProxyDomain || '';
          const keyUrl = domain
            ? `https://${domain}/${vid}/hls-key?videoKey=${vid}&key=enc.key`
            : `/api/pw-proxy/streama.pimaxer.in/${vid}/hls-key?videoKey=${vid}&key=enc.key`;

          let ready = false;
          for (let attempt = 0; attempt < 12 && !cancelled; attempt += 1) {
            try {
              const keyRes = await fetch(keyUrl);
              if (keyRes.status === 200) {
                ready = true;
                break;
              }
            } catch {
              // Retry after short delay
            }
            await new Promise((r) => setTimeout(r, 1500));
          }
          if (!ready && !cancelled) {
            throw new Error('Secure stream key authentication timed out. Please retry.');
          }
        }

        if (cancelled) return;

        const keys = streamRes.data?.clearKeys || null;
        const isDash = Boolean(keys) || cleanUrl.includes('.mpd');
        setClearKeys(keys);
        setStreamUrl(cleanUrl);
        setStreamKind(isDash ? 'dash' : 'hls');

        // Schedule proactive signed-URL refresh before signature expiration
        const refreshAt = Number(
          streamRes.signatureRefreshAt || streamRes.data?.signatureRefreshAt || 0
        );
        if (refreshAt > Date.now() + 15000) {
          if (signatureRefreshTimerRef.current) {
            window.clearTimeout(signatureRefreshTimerRef.current);
          }
          const delayMs = Math.min(refreshAt - Date.now(), 6 * 60 * 60 * 1000);
          signatureRefreshTimerRef.current = window.setTimeout(async () => {
            try {
              const refreshed = await fetchStreamUrl(resolvedVideoId, resolvedVideoUrl);
              const nextUrl = normalizeStreamUrl(
                refreshed?.data?.streamUrl || refreshed?.data?.url || ''
              );
              if (refreshed?.success && nextUrl) {
                signedQueryRef.current = extractSignedQuery(
                  nextUrl,
                  refreshed.data?.signedUrlQuery,
                  refreshed.data?.signedUrl
                );
              }
            } catch {
              // Non-fatal; active segments keep playing until retry
            }
          }, delayMs);
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || 'Unable to load live stream right now.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (signatureRefreshTimerRef.current) {
        window.clearTimeout(signatureRefreshTimerRef.current);
      }
    };
  }, [batchId, childId, subjectId, topicId, queryVideoId, queryVideoUrl, reloadNonce, fetchStreamUrl]);

  // Attach HLS.js or Shaka Player when streamUrl & streamKind are ready
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !streamUrl || !streamKind || streamKind === 'youtube') return;

    let destroyed = false;

    const cleanupPlayers = async () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (shakaRef.current) {
        await shakaRef.current.destroy().catch(() => {});
        shakaRef.current = null;
      }
    };

    if (streamKind === 'hls') {
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          backBufferLength: 60,
          xhrSetup: (xhr, reqUrl) => {
            const signedUrl = appendSignedQuery(reqUrl, signedQueryRef.current);
            xhr.open('GET', signedUrl, true);
          },
        });
        hlsRef.current = hls;
        hls.loadSource(streamUrl);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (destroyed) return;
          const opts: QualityOption[] = hls.levels.map((lvl, idx) => ({
            id: idx,
            label: lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`,
          }));
          setQualities(opts);
          setSelectedQuality('auto');
          void video.play().catch(() => {});
        });

        let networkRecoveries = 0;
        let mediaRecoveries = 0;
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (destroyed) return;
          if (!data.fatal) {
            return;
          }
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 3) {
            networkRecoveries += 1;
            hls.startLoad();
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
            mediaRecoveries += 1;
            hls.recoverMediaError();
            return;
          }
          setError('Live stream connection interrupted. Click Retry to reconnect.');
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = streamUrl;
        void video.play().catch(() => {});
      } else {
        setError('Your browser does not support HLS live playback.');
      }
    } else if (streamKind === 'dash') {
      shaka.polyfill.installAll();
      if (shaka.Player.isBrowserSupported()) {
        const player = new shaka.Player();
        shakaRef.current = player;
        void (async () => {
          try {
            await player.attach(video);
            if (destroyed) return;
            if (clearKeys) {
              player.configure({ drm: { clearKeys } });
            }
            player.getNetworkingEngine()?.registerRequestFilter((_type, request) => {
              if (signedQueryRef.current && Array.isArray(request.uris)) {
                request.uris = request.uris.map((uri) =>
                  appendSignedQuery(uri, signedQueryRef.current)
                );
              }
            });
            await player.load(streamUrl);
            if (destroyed) return;
            const tracks = player.getVariantTracks();
            const uniqueHeights = Array.from(
              new Set(tracks.map((t) => t.height).filter((h): h is number => Boolean(h)))
            ).sort((a, b) => b - a);
            setQualities(uniqueHeights.map((h) => ({ id: h, label: `${h}p` })));
            setSelectedQuality('auto');
            void video.play().catch(() => {});
          } catch {
            if (!destroyed) {
              setError('Unable to start encrypted video stream. Please retry.');
            }
          }
        })();
      } else {
        setError('Your browser does not support encrypted DASH playback.');
      }
    }

    return () => {
      destroyed = true;
      void cleanupPlayers();
    };
  }, [streamUrl, streamKind, clearKeys]);

  // Sync video playback state & live edge
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onTimeUpdate = () => {
      setCurrentTime(video.currentTime || 0);
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
      const buf = video.buffered;
      for (let i = 0; i < buf.length; i += 1) {
        if (video.currentTime >= buf.start(i) && video.currentTime <= buf.end(i)) {
          setBufferedEnd(buf.end(i));
          break;
        }
      }
      if (video.seekable.length > 0) {
        const end = video.seekable.end(video.seekable.length - 1);
        setAtLiveEdge(end - video.currentTime <= 8);
      }
    };

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('timeupdate', onTimeUpdate);
    return () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('timeupdate', onTimeUpdate);
    };
  }, [streamKind]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {});
    } else {
      video.pause();
    }
    scheduleControlsHide();
  }, [scheduleControlsHide]);

  const seekBy = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video) return;
      video.currentTime = Math.max(0, (video.currentTime || 0) + delta);
      scheduleControlsHide();
    },
    [scheduleControlsHide]
  );

  const jumpToLiveEdge = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.seekable.length === 0) return;
    const end = video.seekable.end(video.seekable.length - 1);
    video.currentTime = Math.max(0, end - 2);
    video.playbackRate = 1;
    setSpeed(1);
    scheduleControlsHide();
  }, [scheduleControlsHide]);

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
    scheduleControlsHide();
  };

  const changeSpeed = (nextSpeed: number) => {
    const video = videoRef.current;
    if (video) video.playbackRate = nextSpeed;
    setSpeed(nextSpeed);
    setSettingsTab('closed');
  };

  const changeQuality = (optId: number | 'auto') => {
    setSelectedQuality(optId);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = optId === 'auto' ? -1 : Number(optId);
    } else if (shakaRef.current) {
      if (optId === 'auto') {
        shakaRef.current.configure({ abr: { enabled: true } });
      } else {
        shakaRef.current.configure({ abr: { enabled: false } });
        const track = shakaRef.current
          .getVariantTracks()
          .find((t) => t.height === Number(optId));
        if (track) shakaRef.current.selectVariantTrack(track, true);
      }
    }
    setSettingsTab('closed');
  };

  const toggleFullscreen = () => {
    const target = containerRef.current || document.documentElement;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void target.requestFullscreen().catch(() => {});
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 p-6 text-white">
        <img
          src="/gb-study-icon.png"
          alt="GB STUDY"
          className="h-16 w-16 rounded-2xl object-cover shadow-lg ring-2 ring-white/15"
        />
        <p className="mt-4 animate-pulse text-sm font-medium tracking-wide text-slate-300">
          {statusText}
        </p>
      </div>
    );
  }

  if (error || !streamKind) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 p-6 text-center text-white">
        <img
          src="/gb-study-icon.png"
          alt="GB STUDY"
          className="mb-4 h-14 w-14 rounded-2xl object-cover opacity-90"
        />
        <h1 className="text-lg font-bold">Stream Unavailable</h1>
        <p className="mt-2 max-w-md text-sm text-red-400">
          {error || 'Unable to load this live lecture right now.'}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#5a4bda] px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-90"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Retry Stream</span>
          </button>
          <button
            type="button"
            onClick={goBackToBatch}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-5 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Batch</span>
          </button>
        </div>
      </div>
    );
  }

  if (streamKind === 'youtube') {
    const ytId = extractYouTubeId(streamUrl);
    return (
      <div className="flex h-screen flex-col bg-black text-white">
        <header className="flex items-center justify-between border-b border-white/10 bg-slate-950 px-4 py-2.5">
          <button
            type="button"
            onClick={goBackToBatch}
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </button>
          <p className="truncate px-3 text-xs font-semibold sm:text-sm">{title}</p>
          <span className="text-xs font-bold text-red-500">GB STUDY</span>
        </header>
        <div className="flex-1">
          {ytId ? (
            <iframe
              src={`https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0`}
              title={title}
              allow="autoplay; encrypted-media; fullscreen"
              allowFullScreen
              className="h-full w-full border-0"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-red-400">
              Invalid YouTube stream link.
            </div>
          )}
        </div>
      </div>
    );
  }

  const seekMax =
    videoRef.current && videoRef.current.seekable.length > 0
      ? videoRef.current.seekable.end(videoRef.current.seekable.length - 1)
      : duration || Math.max(currentTime, 1);

  return (
    <div
      ref={containerRef}
      onMouseMove={scheduleControlsHide}
      onTouchStart={scheduleControlsHide}
      className="relative flex h-screen w-screen select-none flex-col justify-center overflow-hidden bg-black text-white"
    >
      <video
        ref={videoRef}
        onClick={togglePlay}
        playsInline
        className="h-full w-full bg-black object-contain"
      />

      {/* Top Overlay */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/80 via-black/40 to-transparent px-4 py-3 transition-opacity duration-300 ${
          showControls ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="pointer-events-auto flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={goBackToBatch}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-black/50 px-3 text-xs font-medium backdrop-blur-sm hover:bg-white/15"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </button>
          <h1 className="truncate text-sm font-semibold sm:text-base">{title}</h1>
        </div>

        <button
          type="button"
          onClick={jumpToLiveEdge}
          className="pointer-events-auto inline-flex shrink-0 items-center gap-1.5 rounded-full bg-red-600/90 px-3 py-1 text-xs font-bold text-white shadow"
        >
          <Radio className="h-3.5 w-3.5" />
          <span>{atLiveEdge ? 'LIVE' : 'Go Live'}</span>
        </button>
      </div>

      {/* Bottom Controls Overlay */}
      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pb-4 pt-10 transition-opacity duration-300 ${
          showControls ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        {/* Scrub Bar */}
        <div className="relative mb-3 flex items-center">
          <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/25">
            <div
              className="absolute inset-y-0 left-0 bg-white/40"
              style={{ width: `${seekMax > 0 ? Math.min(100, (bufferedEnd / seekMax) * 100) : 0}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 bg-[#7567ee]"
              style={{ width: `${seekMax > 0 ? Math.min(100, (currentTime / seekMax) * 100) : 0}%` }}
            />
          </div>
          <input
            type="range"
            aria-label="Seek timeline"
            min={0}
            max={Math.max(1, Math.floor(seekMax))}
            value={Math.min(Math.floor(currentTime), Math.max(1, Math.floor(seekMax)))}
            onChange={(e) => {
              const video = videoRef.current;
              if (video) {
                video.currentTime = Number(e.target.value);
              }
            }}
            className="absolute inset-0 h-4 w-full cursor-pointer opacity-0"
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 sm:gap-3">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Pause' : 'Play'}
              className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/15"
            >
              {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 fill-current" />}
            </button>

            <button
              type="button"
              onClick={() => seekBy(-10)}
              aria-label="Rewind 10 seconds"
              className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/15"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => seekBy(10)}
              aria-label="Forward 10 seconds"
              className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/15"
            >
              <RotateCw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
              className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/15"
            >
              {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            </button>

            <span className="ml-1 text-xs font-medium tabular-nums text-white/85">
              {formatClock(currentTime)}
              {duration > 0 && Number.isFinite(duration) ? ` / ${formatClock(duration)}` : ''}
            </span>
          </div>

          <div className="relative flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setSettingsTab((prev) => (prev === 'closed' ? 'menu' : 'closed'))
              }
              aria-label="Playback settings"
              className="inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold hover:bg-white/15"
            >
              <Settings className="h-4 w-4" />
              <span className="hidden sm:inline">{speed !== 1 ? `${speed}x` : 'Settings'}</span>
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/15"
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>

            {settingsTab !== 'closed' && (
              <div className="absolute bottom-12 right-0 z-30 w-48 overflow-hidden rounded-xl border border-white/15 bg-[#17171C] p-1.5 text-sm shadow-2xl">
                {settingsTab === 'menu' && (
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => setSettingsTab('speed')}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/10"
                    >
                      <span>Speed</span>
                      <span className="text-xs text-slate-300">{speed}x</span>
                    </button>
                    {qualities.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSettingsTab('quality')}
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/10"
                      >
                        <span>Quality</span>
                        <span className="text-xs text-slate-300">
                          {selectedQuality === 'auto'
                            ? 'Auto'
                            : qualities.find((q) => q.id === selectedQuality)?.label || 'Auto'}
                        </span>
                      </button>
                    )}
                  </div>
                )}

                {settingsTab === 'speed' && (
                  <div className="max-h-56 overflow-y-auto space-y-0.5">
                    <button
                      type="button"
                      onClick={() => setSettingsTab('menu')}
                      className="w-full border-b border-white/10 px-3 py-1.5 text-left text-xs font-bold text-slate-300"
                    >
                      ← Speed
                    </button>
                    {SPEED_OPTIONS.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => changeSpeed(opt)}
                        className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left hover:bg-white/10 ${
                          speed === opt ? 'bg-[#7567ee]/30 font-semibold text-white' : ''
                        }`}
                      >
                        <span>{opt}x</span>
                      </button>
                    ))}
                  </div>
                )}

                {settingsTab === 'quality' && (
                  <div className="max-h-56 overflow-y-auto space-y-0.5">
                    <button
                      type="button"
                      onClick={() => setSettingsTab('menu')}
                      className="w-full border-b border-white/10 px-3 py-1.5 text-left text-xs font-bold text-slate-300"
                    >
                      ← Quality
                    </button>
                    <button
                      type="button"
                      onClick={() => changeQuality('auto')}
                      className={`block w-full rounded-lg px-3 py-1.5 text-left hover:bg-white/10 ${
                        selectedQuality === 'auto' ? 'bg-[#7567ee]/30 font-semibold' : ''
                      }`}
                    >
                      Auto
                    </button>
                    {qualities.map((q) => (
                      <button
                        key={String(q.id)}
                        type="button"
                        onClick={() => changeQuality(q.id)}
                        className={`block w-full rounded-lg px-3 py-1.5 text-left hover:bg-white/10 ${
                          selectedQuality === q.id ? 'bg-[#7567ee]/30 font-semibold' : ''
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
