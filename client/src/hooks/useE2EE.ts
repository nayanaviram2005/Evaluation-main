import { useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '~/context/AuthContext';
import { e2ee } from '~/crypto/service';

/** Sets up this device's keys once I am logged in, and re-renders when keys or decrypted texts change. Call it where the app starts. */
export const useE2EESetup = () => {
	const { user } = useAuth();
	useEffect(() => {
		if (user) void e2ee.init(user._id);
		else e2ee.reset();
	}, [user?._id]); // eslint-disable-line react-hooks/exhaustive-deps
};

/** Status of my keys on this device (and a version number that changes whenever decrypted texts do) */
export const useE2EE = () => {
	useSyncExternalStore(e2ee.subscribe, () => e2ee.version);
	return e2ee;
};
