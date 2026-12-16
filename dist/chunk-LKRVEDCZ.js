// src/store/follow.ts
function followSnapshot(source, run) {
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

export {
  followSnapshot
};
