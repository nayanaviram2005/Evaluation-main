/* eslint-disable jsx-a11y/media-has-caption */
import { useEffect, useRef, useState } from 'react';
import { FileText, Download, MoreVertical, Pause, Play } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';

interface RenderAttachmentProps {
	file: 'video' | 'image' | 'audio' | 'document' | 'file' | string;
	url: string;
	/** original file name, when the server kept it */
	name?: string;
}

/**
 * Chrome's MediaRecorder writes WebM without a duration, so a voice note shows 0:00 until it has played through.
 * Seeking far past the end once makes the browser work the real duration out; then go back to the start.
 */
const SPEEDS = [1, 1.5, 2];

const formatTime = (seconds: number) => {
	if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
	const whole = Math.floor(seconds);
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

const BARS = 36;
const FLAT_PEAKS = Array.from({ length: BARS }, () => 0.25);
const peakCache = new Map<string, number[]>();

/** Where the listener stopped, per voice note, so reopening the chat resumes from there. */
const positionKey = (url: string) => `vedaz:audio-position:${url}`;
const readPosition = (url: string) => {
	try {
		const value = Number(localStorage.getItem(positionKey(url)));
		return Number.isFinite(value) && value > 0 ? value : 0;
	} catch {
		return 0;
	}
};
const writePosition = (url: string, seconds: number) => {
	try {
		if (seconds > 0.5) localStorage.setItem(positionKey(url), String(seconds));
		else localStorage.removeItem(positionKey(url));
	} catch {
		/* storage can be full or blocked; resuming is only a nicety */
	}
};

/** Decode the clip once and reduce it to BARS loudness values (0..1). Falls back to flat bars if decoding fails. */
const usePeaks = (url: string) => {
	const [peaks, setPeaks] = useState<number[]>(() => peakCache.get(url) ?? FLAT_PEAKS);

	useEffect(() => {
		const cached = peakCache.get(url);
		if (cached) {
			setPeaks(cached);
			return;
		}
		let cancelled = false;
		const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!Ctx) return;
		const run = async () => {
			const context = new Ctx();
			try {
				const response = await fetch(url);
				const data = await response.arrayBuffer();
				const buffer = await context.decodeAudioData(data);
				const channel = buffer.getChannelData(0);
				const size = Math.max(1, Math.floor(channel.length / BARS));
				const values: number[] = [];
				for (let i = 0; i < BARS; i++) {
					let sum = 0;
					for (let j = i * size; j < Math.min(channel.length, (i + 1) * size); j++) sum += Math.abs(channel[j]);
					values.push(sum / size);
				}
				const max = Math.max(...values, 1e-6);
				const normalised = values.map((v) => Math.max(0.12, v / max));
				peakCache.set(url, normalised);
				if (!cancelled) setPeaks(normalised);
			} catch {
				/* keep the flat bars */
			} finally {
				context.close().catch(() => undefined);
			}
		};
		void run();
		return () => {
			cancelled = true;
		};
	}, [url]);

	return peaks;
};

const AudioPlayer = ({ url }: { url: string }) => {
	const ref = useRef<HTMLAudioElement>(null);
	const peaks = usePeaks(url);
	const lastSavedRef = useRef(0);
	const fixingRef = useRef(false);
	const [playing, setPlaying] = useState(false);
	const [current, setCurrent] = useState(0);
	const [duration, setDuration] = useState(0);
	const [speed, setSpeed] = useState(1);

	useEffect(() => {
		const audio = ref.current;
		if (!audio) return;
		const readDuration = () => {
			if (Number.isFinite(audio.duration)) {
				setDuration(audio.duration);
				if (fixingRef.current) {
					fixingRef.current = false;
					restore(audio);
				}
			}
		};
		const restore = (el: HTMLAudioElement) => {
			const saved = readPosition(url);
			const target = saved > 0 && saved < (el.duration || Infinity) - 0.5 ? saved : 0;
			el.currentTime = target;
			setCurrent(target);
		};
		const onMeta = () => {
			if (audio.duration === Infinity || Number.isNaN(audio.duration)) {
				fixingRef.current = true;
				audio.currentTime = 1e101;
			} else {
				readDuration();
				restore(audio);
			}
		};
		const onTime = () => {
			readDuration();
			if (fixingRef.current) return;
			setCurrent(audio.currentTime);
			if (Math.abs(audio.currentTime - lastSavedRef.current) >= 1) {
				lastSavedRef.current = audio.currentTime;
				writePosition(url, audio.currentTime);
			}
		};
		const onPlay = () => setPlaying(true);
		const onPause = () => {
			setPlaying(false);
			if (!fixingRef.current && !audio.ended) writePosition(url, audio.currentTime);
		};
		const onEnded = () => {
			setPlaying(false);
			setCurrent(0);
			lastSavedRef.current = 0;
			writePosition(url, 0);
		};
		audio.addEventListener('loadedmetadata', onMeta);
		audio.addEventListener('durationchange', readDuration);
		audio.addEventListener('timeupdate', onTime);
		audio.addEventListener('play', onPlay);
		audio.addEventListener('pause', onPause);
		audio.addEventListener('ended', onEnded);
		return () => {
			audio.removeEventListener('loadedmetadata', onMeta);
			audio.removeEventListener('durationchange', readDuration);
			audio.removeEventListener('timeupdate', onTime);
			audio.removeEventListener('play', onPlay);
			audio.removeEventListener('pause', onPause);
			audio.removeEventListener('ended', onEnded);
		};
	}, [url]);

	const toggle = () => {
		const audio = ref.current;
		if (!audio) return;
		if (audio.paused) audio.play().catch(() => setPlaying(false));
		else audio.pause();
	};

	const seek = (value: number) => {
		const audio = ref.current;
		if (!audio || !duration) return;
		audio.currentTime = value;
		setCurrent(value);
	};

	const changeSpeed = (value: number) => {
		setSpeed(value);
		if (ref.current) ref.current.playbackRate = value;
	};

	return (
		<div className='flex w-[260px] max-w-full items-center gap-2 rounded-full bg-white/80 px-2 py-1.5'>
			<audio
				ref={ref}
				src={url}
				preload='metadata'
				className='hidden'
			/>
			<button
				type='button'
				onClick={toggle}
				aria-label={playing ? 'Pause' : 'Play'}
				className='flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-[#641368] text-white hover:bg-[#4f0f52]'
			>
				{playing ? <Pause size={14} /> : <Play size={14} className='ml-0.5' />}
			</button>
			<div
				role='slider'
				tabIndex={0}
				aria-label='Seek'
				aria-valuemin={0}
				aria-valuemax={Math.round(duration)}
				aria-valuenow={Math.round(current)}
				onClick={(e) => {
					const box = e.currentTarget.getBoundingClientRect();
					seek(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * duration);
				}}
				onKeyDown={(e) => {
					if (e.key === 'ArrowRight') seek(Math.min(duration, current + 5));
					if (e.key === 'ArrowLeft') seek(Math.max(0, current - 5));
				}}
				className='flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-[2px]'
			>
				{peaks.map((peak, i) => (
					<span
						key={i}
						className={`w-full min-w-[2px] rounded-full ${duration && (i + 0.5) / peaks.length <= current / duration ? 'bg-[#641368]' : 'bg-gray-300'}`}
						style={{ height: `${Math.round(peak * 100)}%` }}
					/>
				))}
			</div>
			<span className='flex-shrink-0 text-[11px] tabular-nums text-gray-600'>
				{formatTime(playing || current > 0 ? current : duration)}
			</span>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						type='button'
						aria-label='More options'
						className='flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100'
					>
						<MoreVertical size={16} />
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent
					align='end'
					className='w-44'
				>
					<DropdownMenuItem asChild>
						<a
							href={url}
							download
							target='_blank'
							rel='noopener noreferrer'
							className='flex cursor-pointer items-center gap-2'
						>
							<Download size={14} />
							Download
						</a>
					</DropdownMenuItem>
					{SPEEDS.map((value) => (
						<DropdownMenuItem
							key={value}
							onSelect={() => changeSpeed(value)}
							className='flex cursor-pointer items-center justify-between'
						>
							<span>Speed {value}x</span>
							{speed === value && <span className='text-[#641368]'>✓</span>}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
};

const extensionOf = (url: string, name?: string) => {
	const source = name || url.split('?')[0];
	const ext = source.includes('.') ? source.split('.').pop() : '';
	return (ext || '').toUpperCase().slice(0, 5);
};

const RenderAttachment = ({ file, url, name }: RenderAttachmentProps) => {
	switch (file) {
		case 'video':
			return (
				<video
					className='w-[240px] max-w-full rounded-lg bg-black'
					src={url}
					preload='metadata'
					controls
					playsInline
				/>
			);

		case 'image':
			return (
				<a
					href={url}
					target='_blank'
					rel='noopener noreferrer'
					className='block'
				>
					<img
						src={url}
						alt={name || 'Attachment'}
						className='max-h-[220px] w-auto max-w-[240px] rounded-lg object-cover'
					/>
				</a>
			);

		case 'audio':
			return <AudioPlayer url={url} />;

		default: {
			const ext = extensionOf(url, name);
			return (
				<a
					href={url}
					target='_blank'
					rel='noopener noreferrer'
					download={name || true}
					className='flex w-[240px] max-w-full items-center gap-3 rounded-lg border border-purple-100 bg-white/80 p-2.5 text-left no-underline hover:bg-purple-50'
				>
					<span className='flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-[#641368] text-white'>
						<FileText size={20} />
					</span>
					<span className='min-w-0 flex-1'>
						<span className='block truncate text-sm font-medium text-gray-900'>{name || (ext ? `${ext} document` : 'Document')}</span>
						<span className='block text-[11px] text-gray-500'>{ext || 'FILE'} · Tap to open</span>
					</span>
					<Download
						size={16}
						className='flex-shrink-0 text-gray-500'
					/>
				</a>
			);
		}
	}
};

export default RenderAttachment;
