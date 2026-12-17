/** A small built-in emoji set (no library): a few dozen per category is plenty for a chat box */
export interface EmojiCategory {
	id: string;
	label: string;
	icon: string;
	emojis: string[];
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
	{
		id: 'smileys',
		label: 'Smileys',
		icon: '😀',
		emojis: ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '🙂', '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😋', '😛', '😜', '🤪', '🤗', '🤔', '🤨', '😐', '😶', '🙄', '😏', '😴', '😌', '😔', '😢', '😭', '😤', '😡', '🥺', '😱', '😳', '🥳', '😎', '🤯'],
	},
	{
		id: 'gestures',
		label: 'People',
		icon: '👍',
		emojis: ['👍', '👎', '👌', '✌️', '🤞', '🤟', '🤘', '👏', '🙌', '👐', '🤝', '🙏', '💪', '👋', '🤚', '✋', '🖐️', '👊', '✊', '🤛', '🤜', '☝️', '👆', '👇', '👈', '👉', '🫶', '🤌', '💅', '🧠'],
	},
	{
		id: 'hearts',
		label: 'Hearts',
		icon: '❤️',
		emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '✨', '🔥', '⭐', '🌟', '💯', '🎉', '🎊'],
	},
	{
		id: 'nature',
		label: 'Nature',
		icon: '🐶',
		emojis: ['🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🦋', '🐝', '🌸', '🌹', '🌻', '🌴', '🌈', '☀️', '🌙', '⚡', '❄️', '🌊'],
	},
	{
		id: 'food',
		label: 'Food',
		icon: '🍕',
		emojis: ['🍎', '🍌', '🍉', '🍇', '🍓', '🍒', '🥭', '🍍', '🥑', '🌽', '🥕', '🍞', '🧀', '🍳', '🥞', '🍔', '🍟', '🍕', '🌮', '🍜', '🍣', '🍦', '🍩', '🍪', '🎂', '☕', '🍵', '🥤', '🍺', '🍷'],
	},
	{
		id: 'objects',
		label: 'Objects',
		icon: '💡',
		emojis: ['⚽', '🏀', '🏏', '🎮', '🎧', '🎵', '📱', '💻', '📷', '📚', '✏️', '📌', '📎', '🔑', '🔒', '💡', '🔔', '🎁', '💰', '🚗', '✈️', '🏠', '⏰', '✅', '❌', '❓', '❗', '💬', '👀', '🙈'],
	},
];

/** Six quick reactions, like in most chat apps */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
