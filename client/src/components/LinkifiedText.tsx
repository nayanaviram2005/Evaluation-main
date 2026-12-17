import { splitLinks } from '~/utils/links';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Wraps every occurrence of `highlight` in <mark> (search results) */
const Highlighted = ({ text, highlight, current }: { text: string; highlight?: string; current?: boolean }) => {
	if (!highlight) return <>{text}</>;
	const parts = text.split(new RegExp(`(${escapeRegex(highlight)})`, 'gi'));
	return (
		<>
			{parts.map((part, i) =>
				i % 2 === 1 ? (
					<mark key={i} className={`rounded px-0.5 ${current ? 'bg-orange-300' : 'bg-yellow-200'}`}>
						{part}
					</mark>
				) : (
					part
				)
			)}
		</>
	);
};

/** Message text with its links clickable (opens in a new tab), and search matches highlighted */
const LinkifiedText = ({ text, className, highlight, current }: { text: string; className?: string; highlight?: string; current?: boolean }) => (
	<span className={className}>
		{splitLinks(text).map((part, i) =>
			part.href ? (
				<a
					key={i}
					href={part.href}
					target='_blank'
					rel='noopener noreferrer'
					className='text-blue-600 underline underline-offset-2 break-all hover:text-blue-800'
					onClick={(e) => e.stopPropagation()}
				>
					<Highlighted text={part.text} highlight={highlight} current={current} />
				</a>
			) : (
				<span key={i}>
					<Highlighted text={part.text} highlight={highlight} current={current} />
				</span>
			)
		)}
	</span>
);

export default LinkifiedText;
