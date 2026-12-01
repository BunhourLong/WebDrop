/**
 * In-memory FirestorePort and AuthPort for this package's unit tests. The
 * real SDKs are tested against the emulators in apps/web.
 */
import type { DocumentFields } from '@webdrop/shared/firestore';
import {
  fakeAdapter,
  FakeTimestamp,
  SERVER_TIMESTAMP,
} from '@webdrop/shared/firestore/testData';
import type {
  AuthPort,
  AuthUser,
  DocSnapshot,
  FirestorePort,
  PageQuery,
  WriteOp,
} from '../../src/cloud/ports';

export class FakeStore implements FirestorePort {
  readonly ts = fakeAdapter;
  readonly docs = new Map<string, DocumentFields>();
  readonly pending = new Set<string>();
  /** Every call, in order, e.g. `set users/a/devices/x`. */
  readonly calls: string[] = [];
  readonly batchSizes: number[] = [];
  /** Set to make the next writes fail. */
  failWith?: unknown;
  private watchers = new Map<string, Set<(s: DocSnapshot | null) => void>>();

  private snap(path: string): DocSnapshot | null {
    const data = this.docs.get(path);
    if (!data) return null;
    return {
      id: path.split('/').pop()!,
      data,
      pending: this.pending.has(path),
    };
  }

  private notify(path: string) {
    for (const w of this.watchers.get(path) ?? []) w(this.snap(path));
  }

  private apply(op: WriteOp) {
    if (op.type === 'delete') this.docs.delete(op.path);
    else {
      const base = op.merge ? this.docs.get(op.path) ?? {} : {};
      // The server resolves serverTimestamp() to its own time.
      const data = Object.fromEntries(
        Object.entries(op.data).map(([k, v]) => [
          k,
          v === SERVER_TIMESTAMP ? new FakeTimestamp(Date.now()) : v,
        ]),
      );
      this.docs.set(op.path, { ...base, ...data });
    }
    this.notify(op.path);
  }

  async set(path: string, data: DocumentFields, merge?: boolean) {
    this.calls.push(`set ${path}`);
    if (this.failWith) throw this.failWith;
    this.apply({ type: 'set', path, data, merge });
  }

  async batch(ops: WriteOp[]) {
    this.calls.push(`batch ${ops.length}`);
    this.batchSizes.push(ops.length);
    if (ops.length > 500) throw new Error('batch over 500');
    if (this.failWith) throw this.failWith;
    ops.forEach(op => this.apply(op));
  }

  async getFromServer(path: string) {
    this.calls.push(`get ${path}`);
    return this.docs.get(path) ?? null;
  }

  async get(path: string) {
    this.calls.push(`get (cache or server) ${path}`);
    return this.snap(path);
  }

  async query(col: string, q: PageQuery, opts?: { fromServer?: boolean }) {
    this.calls.push(`query ${col}${opts?.fromServer ? ' (server)' : ''}`);
    const depth = col.split('/').length + 1;
    let rows = [...this.docs.keys()]
      .filter(p => p.startsWith(`${col}/`) && p.split('/').length === depth)
      .map(p => this.snap(p)!);
    if (q.orderBy) {
      const { field, direction } = q.orderBy;
      const ms = (s: DocSnapshot) => (s.data[field] as FakeTimestamp).ms;
      rows.sort((a, b) =>
        direction === 'desc' ? ms(b) - ms(a) : ms(a) - ms(b),
      );
      if (q.startAfter instanceof FakeTimestamp) {
        const after = q.startAfter.ms;
        rows = rows.filter(r =>
          direction === 'desc' ? ms(r) < after : ms(r) > after,
        );
      }
    }
    return rows.slice(0, q.limit);
  }

  watch(path: string, onSnapshot: (s: DocSnapshot | null) => void) {
    const set = this.watchers.get(path) ?? new Set();
    set.add(onSnapshot);
    this.watchers.set(path, set);
    onSnapshot(this.snap(path));
    return () => void set.delete(onSnapshot);
  }

  /** Marks `path` as confirmed by the server and tells its watchers. */
  confirm(path: string) {
    this.pending.delete(path);
    this.notify(path);
  }

  async waitForPendingWrites() {
    this.calls.push('waitForPendingWrites');
  }

  async clearLocalCache() {
    this.calls.push('clearLocalCache');
  }
}

const account = (
  uid: string,
  email: string | null,
  isAnonymous = false,
): AuthUser => ({
  uid,
  email,
  displayName: null,
  photoURL: null,
  isAnonymous,
});

export class FakeAuth implements AuthPort {
  user: AuthUser | null = null;
  readonly accounts = new Map<string, { uid: string; password: string }>();
  readonly calls: string[] = [];

  async ready() {}
  currentUser() {
    return this.user;
  }
  async signInAnonymously() {
    this.calls.push('signInAnonymously');
    return (this.user = account(
      `anon-${this.accounts.size + 1}`,
      null,
      true,
    ));
  }
  async signUp(email: string, password: string) {
    this.calls.push('signUp');
    if (this.accounts.has(email)) throw { code: 'auth/email-already-in-use' };
    const uid = `uid-${this.accounts.size + 1}`;
    this.accounts.set(email, { uid, password });
    return (this.user = account(uid, email));
  }
  async signIn(email: string, password: string) {
    this.calls.push('signIn');
    const a = this.accounts.get(email);
    if (!a || a.password !== password)
      throw { code: 'auth/invalid-credential' };
    return (this.user = account(a.uid, email));
  }
  async linkWithEmail(email: string, password: string) {
    this.calls.push('linkWithEmail');
    if (!this.user?.isAnonymous) throw { code: 'auth/no-current-user' };
    if (this.accounts.has(email)) throw { code: 'auth/email-already-in-use' };
    const uid = this.user.uid;
    this.accounts.set(email, { uid, password });
    return (this.user = { ...this.user, email, isAnonymous: false });
  }
  async linkWithGoogle() {
    this.calls.push('linkWithGoogle');
    if (!this.user?.isAnonymous) throw { code: 'auth/no-current-user' };
    return (this.user = {
      ...this.user,
      email: 'google@webdrop.test',
      displayName: 'Google user',
      isAnonymous: false,
    });
  }
  async linkWithApple() {
    this.calls.push('linkWithApple');
    if (!this.user?.isAnonymous) throw { code: 'auth/no-current-user' };
    return (this.user = {
      ...this.user,
      email: 'apple@webdrop.test',
      displayName: 'Apple user',
      isAnonymous: false,
    });
  }
  async signInWithGoogle() {
    this.calls.push('signInWithGoogle');
    return (this.user = account('google-1', 'google@webdrop.test'));
  }
  async signInWithApple() {
    this.calls.push('signInWithApple');
    return (this.user = account('apple-1', 'apple@webdrop.test'));
  }
  async signOut() {
    this.calls.push('signOut');
    this.user = null;
  }
  async reauthenticate(password: string) {
    this.calls.push('reauthenticate');
    const a = this.user?.email && this.accounts.get(this.user.email);
    if (!a || a.password !== password) throw { code: 'auth/wrong-password' };
  }
  async deleteCurrentUser() {
    this.calls.push('deleteCurrentUser');
    if (this.user?.email) this.accounts.delete(this.user.email);
    this.user = null;
  }
}
