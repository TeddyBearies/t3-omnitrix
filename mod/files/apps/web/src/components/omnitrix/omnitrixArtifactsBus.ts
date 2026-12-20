const listeners = new Set<() => void>();

export function requestOpenOmnitrixArtifacts(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeOpenOmnitrixArtifacts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
