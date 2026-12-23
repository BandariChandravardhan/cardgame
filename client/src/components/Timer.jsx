import { useEffect, useState } from 'react';

// The countdown is driven by the SERVER deadline, corrected by the clock
// offset measured when the view arrived. The client never decides that time is
// up - it only displays what the server told it. When it hits zero, nothing
// happens locally: the server's own timer resolves the round and sends us the
// result.
function remainingMs(deadline, skew) {
  return deadline - (Date.now() + skew);
}

export default function Timer({ deadline, skew = 0 }) {
  const [left, setLeft] = useState(() => remainingMs(deadline, skew));

  useEffect(() => {
    if (!deadline) return undefined;
    setLeft(remainingMs(deadline, skew));
    const id = setInterval(() => setLeft(remainingMs(deadline, skew)), 250);
    return () => clearInterval(id);
  }, [deadline, skew]);

  if (!deadline) return null;

  const seconds = Math.max(0, Math.ceil(left / 1000));
  return (
    <div className={`timer${seconds <= 5 ? ' timer--low' : ''}`}>
      <span className="timer__value">{seconds}</span>
      <span className="timer__unit">s</span>
    </div>
  );
}
