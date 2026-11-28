'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Tester, TesterFile, TranscriptCue } from '@/lib/types';
import { profileAnswers, profileDate, profileText } from '@/lib/dossier';
import { toVtt } from '@/lib/playlytix/transcripts';
import { isPortalBrowser } from '@/lib/portalBrowser';
import TranscriptPanel, { useTranscript } from './TranscriptPanel';
import s from './TesterProfile.module.css';

export type VideoMetadata = { durationSec?: number; width?: number; height?: number; thumbnail?: string };
function readMetadata(video: HTMLVideoElement): VideoMetadata {
  return { durationSec: Number.isFinite(video.duration) ? video.duration : undefined, width: video.videoWidth || undefined, height: video.videoHeight || undefined };
}
function duration(seconds?: number) {
  if (seconds === undefined) return undefined;
  const value = Math.floor(seconds);
  return value >= 3600 ? `${Math.floor(value / 3600)}:${String(Math.floor(value % 3600 / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}` : `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}
function title(file: TesterFile, index: number) { return profileText(file.title || file.name || `Video ${index + 1}`); }

function Thumbnail({ file, metadata, onMetadata }: { file: TesterFile; metadata?: VideoMetadata; onMetadata: (id: string, data: VideoMetadata) => void }) {
  const callback = useRef(onMetadata);
  useEffect(() => { callback.current = onMetadata; }, [onMetadata]);
  const [failedImage, setFailedImage] = useState(false);
  useEffect(() => {
    if (!file.url) return;
    const video = document.createElement('video');
    video.preload = 'metadata'; video.muted = true; video.playsInline = true;
    // Canvas preview needs CORS; the actual player does not.
    video.crossOrigin = 'anonymous';
    let stopped = false;
    const cleanup = () => { stopped = true; video.removeAttribute('src'); video.load(); };
    const timeout = setTimeout(cleanup, 15000);
    video.onloadedmetadata = () => {
      if (stopped) return;
      callback.current(file.id, readMetadata(video));
      if (file.thumbnailUrl && !failedImage) { clearTimeout(timeout); cleanup(); return; }
      video.currentTime = Math.min(1, Number.isFinite(video.duration) ? video.duration / 2 : 1);
    };
    video.onseeked = () => {
      if (stopped) return;
      try {
        const canvas = document.createElement('canvas'); canvas.width = 192; canvas.height = 108;
        canvas.getContext('2d')?.drawImage(video, 0, 0, 192, 108);
        callback.current(file.id, { thumbnail: canvas.toDataURL('image/jpeg') });
      } catch { /* Storage CORS or unsupported codecs: retain the placeholder. */ }
      clearTimeout(timeout); cleanup();
    };
    video.onerror = () => { clearTimeout(timeout); cleanup(); };
    video.src = file.url;
    return () => { clearTimeout(timeout); video.onloadedmetadata = null; video.onseeked = null; video.onerror = null; cleanup(); };
  }, [file.id, file.url, file.thumbnailUrl, failedImage]);
  const src = !failedImage && file.thumbnailUrl || metadata?.thumbnail;
  return <div className={`${s.thumbnail} ${s.stripes}`}>
    {/* Temporary signed media and canvas frames must not enter an image cache. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {src && <img src={src} alt="" onError={() => setFailedImage(true)} />}
    {duration(file.durationSec ?? metadata?.durationSec) && <span className={`${s.duration} ${s.numeric}`}>{duration(file.durationSec ?? metadata?.durationSec)}</span>}
  </div>;
}

/** A same-origin blob URL, so captions need no CORS from the storage host and never expire. */
function useVttUrl(cues?: TranscriptCue[]) {
  const url = useMemo(() => cues?.length ? URL.createObjectURL(new Blob([toVtt(cues)], { type: 'text/vtt' })) : undefined, [cues]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}

const UNPLAYABLE = "This video can't be played in the browser";
/** Why a video has no playable link, or undefined when it should play. */
function unplayableReason(file: TesterFile): string | undefined {
  if (file.videoState === 'preparing') return 'This video is still being prepared. Reload the page later to watch it.';
  if (file.videoState === 'unavailable') return "This video isn't available.";
  return file.url ? undefined : UNPLAYABLE;
}
/** Playlist sub-label for a video that can't play yet. */
const STATE_LABEL: Partial<Record<NonNullable<TesterFile['videoState']>, string>> = { preparing: 'Preparing…', unavailable: 'Unavailable' };

function matchesRecording(original: TesterFile, candidate: TesterFile) {
  // Older Portal payloads omit fileId. Only use their metadata when it identifies one file.
  if (original.portalFileId !== undefined) return original.portalFileId === candidate.portalFileId;
  return Boolean(original.name) && original.name === candidate.name && original.questionId === candidate.questionId &&
    original.mimeType === candidate.mimeType && original.uploadedAt === candidate.uploadedAt;
}

async function refreshRecording(testerId: string, file: TesterFile, signal: AbortSignal) {
  const testId = window.location.pathname.match(/^\/tests\/([1-9]\d*)\//)?.[1];
  if (!testId) return;
  const session = await fetch('/api/portal/session', { cache: 'no-store', signal });
  if (!session.ok) return;
  const { sid, clientId } = await session.json() as { sid: string; clientId: string };
  if (!testerId.startsWith(`portal_${clientId}_${testId}_s_`)) return;
  const response = await fetch(`/api/portal/tests/${testId}`, { cache: 'no-store', headers: { 'x-portal-session': sid }, signal });
  if (!response.ok) return;
  const { testers } = await response.json() as { testers: Tester[] };
  const matches = testers.find(tester => tester.id === testerId)?.files?.filter(candidate => matchesRecording(file, candidate));
  if (matches?.length !== 1 || unplayableReason(matches[0])) return;
  return matches[0].url;
}

function Player({ file, name, captions, onVideo, onMetadata, refreshUrl }: {
  file: TesterFile; name: string; captions?: string; onVideo: (video: HTMLVideoElement | null) => void;
  onMetadata: (id: string, data: VideoMetadata) => void; refreshUrl?: (signal: AbortSignal) => Promise<string | undefined>;
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [url, setUrl] = useState(file.url);
  const request = useRef<AbortController | null>(null);
  const lastRefresh = useRef(-Infinity);
  const resume = useRef<{ time: number; play: boolean } | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const reason = unplayableReason(file) ?? (failed ? UNPLAYABLE : undefined);

  async function recover(video: HTMLVideoElement) {
    if (request.current) return;
    // A broken recording can fail under each new signature. Bound automatic retries.
    if (!refreshUrl || Date.now() - lastRefresh.current < 60_000) { setFailed(true); return; }
    lastRefresh.current = Date.now();
    const controller = new AbortController();
    request.current = controller;
    const position = { time: video.currentTime, play: !video.paused && !video.ended };
    try {
      const nextUrl = await refreshUrl(controller.signal);
      if (controller.signal.aborted) return;
      if (!nextUrl || nextUrl === url) { setFailed(true); return; }
      resume.current = position;
      setLoaded(false);
      setUrl(nextUrl);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      request.current = null;
    }
  }

  function loadedMetadata(video: HTMLVideoElement) {
    setLoaded(true);
    onMetadata(file.id, readMetadata(video));
    if (!resume.current) return;
    const { time, play } = resume.current;
    resume.current = null;
    if (time > 0) video.currentTime = Math.min(time, video.duration || time);
    if (play) void video.play().catch(() => {});
  }

  // Recordings are viewed in place only: no download link, and the player's own download item is hidden.
  return <div className={`${s.player} ${loaded ? '' : s.stripes}`}>
    {!reason && <video ref={onVideo} controls controlsList="nodownload" preload="metadata" playsInline src={url} aria-label={name} onError={event => void recover(event.currentTarget)} onLoadedMetadata={event => loadedMetadata(event.currentTarget)}>
      {captions && <track kind="captions" label="Transcript" src={captions} />}
    </video>}
    {reason && <div className={s.playerError}><p>{reason}</p></div>}
  </div>;
}

export default function VideosPanel({ testerId, files, answers, metadata, onMetadata, onLinkedAnswer }: {
  testerId: string; files: TesterFile[]; answers: ReturnType<typeof profileAnswers>; metadata: Record<string, VideoMetadata>;
  onMetadata: (id: string, data: VideoMetadata) => void; onLinkedAnswer: (id: string) => void;
}) {
  const [selected, setSelected] = useState(0);
  const [focused, setFocused] = useState(0);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const file = files[selected] ?? files[0];
  const transcript = useTranscript(file?.transcript);
  const captions = useVttUrl(transcript.cues);
  if (!file) return <p className={s.empty}>No recordings uploaded.</p>;
  const meta = metadata[file.id];
  const width = file.width ?? meta?.width, height = file.height ?? meta?.height;
  const uploaded = profileDate(file.uploadedAt);
  const linked = answers.find(a => a.response.id === file.responseId || a.q.id === file.questionId);
  const refreshUrl = isPortalBrowser() && files.filter(candidate => matchesRecording(file, candidate)).length === 1
    ? (signal: AbortSignal) => refreshRecording(testerId, file, signal)
    : undefined;
  // TODO(spec): Portal uploads point at File questions with no answers[] entry;
  // show a Linked answer action only when an actual response exists.
  return <div className={s.videoGrid}><div>
    <Player key={file.id} file={file} name={title(file, selected)} captions={captions} onVideo={setVideo} onMetadata={onMetadata} refreshUrl={refreshUrl} />
    <h2 className={s.videoTitle}>{title(file, selected)}</h2>
    <p className={`${s.videoMeta} ${s.numeric}`}>{[uploaded ? `Uploaded ${uploaded}` : '', duration(file.durationSec ?? meta?.durationSec), width && height ? `${width} × ${height}` : ''].filter(Boolean).join(' · ')}</p>
    {linked && <button className={s.linked} onClick={() => onLinkedAnswer(linked.response.id)}><div className={s.micro}>Linked answer</div><div className={`${s.linkedText} ${s.truncate}`}>Q{linked.index} · &quot;{profileText(linked.response.rawAnswer)}&quot;</div></button>}
    {/* Keyed per video like the Player, so both reset on a switch; the suffix keeps the two sibling keys apart. */}
    {file.transcript && <TranscriptPanel key={`${file.id}-transcript`} cueRef={file.transcript} transcript={transcript} video={video} />}
  </div><div className={s.playlist} role="listbox" aria-label="Recordings" aria-orientation="vertical">
    {files.map((item, i) => <button key={item.id} ref={el => { items.current[i] = el; }} role="option" aria-selected={i === selected} aria-label={title(item, i)} className={s.playlistItem} tabIndex={focused === i ? 0 : -1} onFocus={() => setFocused(i)} onClick={() => setSelected(i)} onKeyDown={event => {
      if (['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? files.length - 1 : (i + (['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : files.length - 1)) % files.length;
        setFocused(next); items.current[next]?.focus();
      } else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(i); }
    }}><Thumbnail file={item} metadata={metadata[item.id]} onMetadata={onMetadata} /><div className={s.playlistText}><div className={s.playlistTitle}>{title(item, i)}</div><div className={s.playlistSub}>{(item.videoState && STATE_LABEL[item.videoState]) || (selected === i ? 'Playing now' : profileDate(item.uploadedAt))}</div></div></button>)}
  </div></div>;
}
