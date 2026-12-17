import { AbsoluteFill, Img, Sequence, interpolate, staticFile, useCurrentFrame } from 'remotion';
import manifest from '../public/manifest.json';

export const FPS = 30;
const URL_LIVE = 'evaluation-main-ibmx.onrender.com';
const REPO = 'github.com/nayanaviram2005/Evaluation-main';

type Frame = { a?: string; b?: string; hold: number };
type Scene = { id: string; caption: string; sub: string; layout: string; frames: Frame[] };

// What each scene says. Only things the footage actually shows.
const COPY: Record<string, { title: string; sub: string; labels?: [string, string] }> = {
	signin: { title: 'Sign in', sub: 'Email and password, with a session that survives a reload' },
	newchat: { title: 'Find someone and start a chat', sub: 'Search people by name or exact email' },
	live: { title: 'Real-time messaging', sub: 'Two people, two separate browsers: messages arrive instantly with sent, delivered and read ticks', labels: ['Asha Rao', 'Ben Carter'] },
	actions: { title: 'Reactions, replies and emoji', sub: 'React to a message, quote it in a reply, pick any emoji', labels: ['Asha Rao', 'Ben Carter'] },
	voice: { title: 'Voice messages', sub: 'Record in the browser and play it back with a waveform player', labels: ['Asha Rao', 'Ben Carter'] },
	manage: { title: 'Organise your chats', sub: 'Pin a conversation and search inside it' },
	e2ee: { title: 'End-to-end encryption', sub: 'Turn it on per chat. Text is encrypted in the browser; the server only ever stores ciphertext', labels: ['Asha Rao', 'Ben Carter'] },
	groups: { title: 'Group chats', sub: 'Create a group and every member sees messages live', labels: ['Asha Rao (admin)', 'Chitra Nair (member)'] },
	mobile: { title: 'Works on a phone', sub: 'Responsive layout: the chat list and the conversation are separate screens' },
};

const scenes = (manifest.scenes as Scene[]).map((s) => {
	const sum = s.frames.reduce((t, f) => t + f.hold, 0);
	const seconds = Math.max(sum, 4.8);
	const k = seconds / sum;
	return { ...s, seconds, frames: s.frames.map((f) => ({ ...f, secs: f.hold * k })) };
});

const INTRO = 3.5 * FPS;
const OUTRO = 6 * FPS;
const FADE = 10;
const sceneFrames = scenes.map((s) => Math.round(s.seconds * FPS));
export const totalFrames = INTRO + sceneFrames.reduce((a, b) => a + b, 0) + OUTRO;

const BG = 'linear-gradient(135deg, #14081f 0%, #2a0f3d 55%, #3b1356 100%)';
const FONT = 'Segoe UI, system-ui, Helvetica, Arial, sans-serif';

const fade = (frame: number, dur: number) => interpolate(frame, [0, FADE, dur - FADE, dur], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

const Intro = () => {
	const f = useCurrentFrame();
	const o = fade(f, INTRO);
	const y = interpolate(f, [0, 25], [30, 0], { extrapolateRight: 'clamp' });
	return (
		<AbsoluteFill style={{ background: BG, fontFamily: FONT, color: 'white', alignItems: 'center', justifyContent: 'center', opacity: o }}>
			<div style={{ transform: `translateY(${y}px)`, textAlign: 'center' }}>
				<div style={{ fontSize: 120, fontWeight: 800, letterSpacing: -2 }}>Vedaz Chat</div>
				<div style={{ fontSize: 40, marginTop: 14, color: '#d9b8f0' }}>A real-time chat app: walkthrough of the deployed site</div>
				<div style={{ fontSize: 32, marginTop: 44, padding: '12px 28px', borderRadius: 999, background: 'rgba(255,255,255,0.1)', display: 'inline-block' }}>{URL_LIVE}</div>
			</div>
		</AbsoluteFill>
	);
};

const Window = ({ src, width, label, zoom }: { src: string; width: number; label?: string; zoom: number }) => {
	const h = (width * 9) / 16;
	return (
		<div style={{ width, borderRadius: 14, overflow: 'hidden', background: '#fff', boxShadow: '0 30px 70px rgba(0,0,0,0.55)' }}>
			<div style={{ height: 36, background: '#e9e4f0', display: 'flex', alignItems: 'center', padding: '0 14px', gap: 8, fontSize: 18, color: '#4a3a5c', fontWeight: 600 }}>
				<span style={{ width: 11, height: 11, borderRadius: 11, background: '#ff6159' }} />
				<span style={{ width: 11, height: 11, borderRadius: 11, background: '#ffbd2e' }} />
				<span style={{ width: 11, height: 11, borderRadius: 11, background: '#28c941' }} />
				<span style={{ marginLeft: 12 }}>{label ?? URL_LIVE}</span>
			</div>
			<div style={{ width, height: h, overflow: 'hidden' }}>
				<Img src={staticFile(src)} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${zoom})` }} />
			</div>
		</div>
	);
};

const Phone = ({ src, zoom }: { src: string; zoom: number }) => (
	<div style={{ height: 740, width: 342, borderRadius: 44, border: '10px solid #0b0613', overflow: 'hidden', background: '#fff', boxShadow: '0 30px 70px rgba(0,0,0,0.6)' }}>
		<Img src={staticFile(src)} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${zoom})`, transformOrigin: 'top center' }} />
	</div>
);

const SceneView = ({ scene, index, dur }: { scene: (typeof scenes)[number]; index: number; dur: number }) => {
	const f = useCurrentFrame();
	const copy = COPY[scene.id] ?? { title: scene.caption, sub: scene.sub };
	const zoom = interpolate(f, [0, dur], [1, 1.025]);
	// which footage frame is on screen
	let acc = 0;
	const starts = scene.frames.map((fr) => {
		const s = acc;
		acc += Math.round(fr.secs * FPS);
		return s;
	});
	const idx = Math.max(0, starts.filter((s) => s <= f).length - 1);
	const cur = scene.frames[idx];
	const local = f - starts[idx];
	const mobile = scene.layout === 'mobile';
	const split = scene.layout === 'split';
	return (
		<AbsoluteFill style={{ background: BG, fontFamily: FONT, color: 'white', opacity: fade(f, dur) }}>
			<div style={{ position: 'absolute', left: 90, top: 56 }}>
				<div style={{ fontSize: 22, letterSpacing: 4, color: '#c98bf0', fontWeight: 700 }}>{String(index + 1).padStart(2, '0')} / {String(scenes.length).padStart(2, '0')}</div>
				<div style={{ fontSize: 62, fontWeight: 800, marginTop: 6 }}>{copy.title}</div>
				<div style={{ fontSize: 28, color: '#dcc4ee', marginTop: 8, maxWidth: 1700 }}>{copy.sub}</div>
			</div>
			<AbsoluteFill style={{ top: 235, height: 800, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 40 }}>
				{mobile && cur.a && <Phone src={cur.a} zoom={zoom} />}
				{!mobile && !split && cur.a && <Window src={cur.a} width={1260} zoom={zoom} />}
				{split && cur.a && !cur.b && <Window src={cur.a} width={1260} label={scene.id === 'e2ee' && idx === scene.frames.length - 1 ? 'Message as stored on the server' : copy.labels?.[0]} zoom={zoom} />}
				{split && cur.a && cur.b && (
					<>
						<Window src={cur.a} width={910} label={copy.labels?.[0]} zoom={zoom} />
						<Window src={cur.b} width={910} label={copy.labels?.[1]} zoom={zoom} />
					</>
				)}
			</AbsoluteFill>
			<div style={{ position: 'absolute', bottom: 34, right: 90, fontSize: 22, color: '#a98bc2' }}>{URL_LIVE}</div>
			<div style={{ position: 'absolute', bottom: 0, left: 0, height: 5, width: `${((starts[idx] + local) / dur) * 100}%`, background: '#c98bf0' }} />
		</AbsoluteFill>
	);
};

const Outro = () => {
	const f = useCurrentFrame();
	const items = ['Direct and group chats, live over WebSockets', 'Reactions, replies, edit and delete, search, starred messages', 'Voice messages and file sharing', 'Offline outbox, notifications, pin / mute / archive', 'Per-user rate limits and Redis-ready scaling', 'Optional end-to-end encryption in direct chats'];
	return (
		<AbsoluteFill style={{ background: BG, fontFamily: FONT, color: 'white', alignItems: 'center', justifyContent: 'center', opacity: fade(f, OUTRO) }}>
			<div style={{ fontSize: 64, fontWeight: 800 }}>Try it live</div>
			<div style={{ fontSize: 40, marginTop: 14, color: '#e6c9fa' }}>{URL_LIVE}</div>
			<div style={{ marginTop: 40, fontSize: 30, color: '#d9b8f0', lineHeight: 1.7 }}>
				{items.map((t, i) => (
					<div key={t} style={{ opacity: interpolate(f, [20 + i * 10, 34 + i * 10], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }}>
						✓ {t}
					</div>
				))}
			</div>
			<div style={{ marginTop: 44, fontSize: 26, color: '#a98bc2' }}>Source: {REPO}</div>
		</AbsoluteFill>
	);
};

export const Demo = () => {
	let at = INTRO;
	return (
		<AbsoluteFill style={{ background: '#14081f' }}>
			<Sequence from={0} durationInFrames={INTRO}>
				<Intro />
			</Sequence>
			{scenes.map((s, i) => {
				const from = at;
				at += sceneFrames[i];
				return (
					<Sequence key={s.id} from={from} durationInFrames={sceneFrames[i]}>
						<SceneView scene={s} index={i} dur={sceneFrames[i]} />
					</Sequence>
				);
			})}
			<Sequence from={at} durationInFrames={OUTRO}>
				<Outro />
			</Sequence>
		</AbsoluteFill>
	);
};
