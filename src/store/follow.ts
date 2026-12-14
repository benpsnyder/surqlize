/** Subscribe before delivering the first value. A UI callback can synchronously
 * cause the next change. Keep this module independent of the store runtime. */
export function followSnapshot<T>(
	source: { subscribe(listener: () => void): () => void; getSnapshot(): T },
	run: (value: T) => void,
): () => void {
	const update = () => run(source.getSnapshot());
	const stop = source.subscribe(update);
	try {
		update();
		return stop;
	} catch (error) {
		stop();
		throw error;
	}
}
