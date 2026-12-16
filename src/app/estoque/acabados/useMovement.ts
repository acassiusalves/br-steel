import { useState, useRef } from 'react';
import { actionNames, type Overview, type Movement, type Command } from '@/lib/finished/model';
import { signalOrders } from '../../pedidos/updates';
import { api } from './controls';

export function useMovement(data: Pick<Overview, 'version'> | undefined, load: () => void | Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const sending = useRef(false);
  const attempt = useRef({ key: '', request: '' });
  async function save(command: Command): Promise<Movement | undefined> {
    if (sending.current || !data) return;
    sending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const key = JSON.stringify([data.version, command]);
    if (key !== attempt.current.key) attempt.current = { key, request: crypto.randomUUID() };
    try {
      const res = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request: attempt.current.request, version: data.version, command }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      setNotice(actionNames[command.action] + ' · ' + result.event.note);
      signalOrders();
      await load();
      return result.event;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return { save, busy, error, notice, setNotice, setError, sending };
}
