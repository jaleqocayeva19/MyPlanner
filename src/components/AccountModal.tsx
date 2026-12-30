import { useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { CheckCircle2, Cloud, LoaderCircle, LogIn, LogOut, UserRound, X } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase.js'

type SyncStatus = 'local' | 'syncing' | 'synced' | 'error'
type CloudCounts = { pillars: number; tasks: number; memories: number }

export function AccountModal({
  open,
  session,
  syncStatus,
  migrationAvailable,
  cloudCounts,
  migrationError,
  onMigrate,
  onSignOut,
  onClose,
}: {
  open: boolean
  session: Session | null
  syncStatus: SyncStatus
  migrationAvailable: boolean
  cloudCounts: CloudCounts | null
  migrationError: string
  onMigrate: () => Promise<void>
  onSignOut: () => Promise<void>
  onClose: () => void
}) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const [formNotice, setFormNotice] = useState('')

  if (!open) return null

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setBusy(true)
    setFormError('')
    setFormNotice('')
    try {
      const result = mode === 'sign-in'
        ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
        : await supabase.auth.signUp({ email: email.trim(), password })
      if (result.error) throw result.error
      if (mode === 'sign-up' && !result.data.session) {
        setFormNotice('Hesab yaradıldı. Davam etmək üçün e-poçt ünvanınızı təsdiqləyin.')
      } else {
        setFormNotice(mode === 'sign-up' ? 'Hesab yaradıldı və giriş edildi.' : 'Hesaba uğurla daxil oldunuz.')
      }
      setPassword('')
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Hesaba daxil olmaq mümkün olmadı.')
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    setBusy(true)
    setFormError('')
    try {
      await onSignOut()
      setFormNotice('Hesabdan çıxış edildi. Yerli planınız bu cihazda saxlanılır.')
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Hesabdan çıxış etmək mümkün olmadı.')
    } finally {
      setBusy(false)
    }
  }

  async function migrate() {
    setBusy(true)
    setFormError('')
    try {
      await onMigrate()
      setFormNotice('Yerli məlumatlar hesaba köçürüldü və sinxronizasiya aktivləşdirildi.')
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Məlumatları köçürmək mümkün olmadı.')
    } finally {
      setBusy(false)
    }
  }

  const cloudTotal = cloudCounts
    ? cloudCounts.pillars + cloudCounts.tasks + cloudCounts.memories
    : null

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="planner-modal account-modal" role="dialog" aria-modal="true" aria-labelledby="account-title">
        <div className="modal-heading">
          <div>
            <p className="eyebrow">HESAB VƏ SİNXRONİZASİYA</p>
            <h2 id="account-title">Hesab / Giriş</h2>
          </div>
          <button className="icon-button" type="button" aria-label="Pəncərəni bağla" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        {!isSupabaseConfigured && (
          <div className="account-local-notice">
            <Cloud size={18} />
            <div>
              <strong>Yerli rejim aktivdir</strong>
              <p>Bulud hesabını qoşmaq üçün VITE_SUPABASE_URL və VITE_SUPABASE_ANON_KEY dəyişənlərini konfiqurasiya edin. Mövcud planınız bu cihazda işləməyə davam edir.</p>
            </div>
          </div>
        )}

        {isSupabaseConfigured && (session ? (
          <>
            <div className="account-user-card">
              <span className="account-user-icon"><UserRound size={18} /></span>
              <div>
                <strong>Hesaba qoşulub</strong>
                <span>{session.user.email}</span>
              </div>
              <span className={`sync-status-pill sync-${syncStatus}`}>
                {syncStatus === 'syncing' ? <LoaderCircle size={13} className="sync-spinner" /> : <CheckCircle2 size={13} />}
                {syncStatus === 'syncing' ? 'Yüklənir...' : syncStatus === 'synced' ? 'Sinxronlaşdırıldı' : syncStatus === 'error' ? 'Xəta' : 'Yerli rejim'}
              </span>
            </div>

            {migrationAvailable && (
              <div className="account-migration-card">
                <div className="account-migration-title"><Cloud size={17} /><strong>Yerli planı hesaba köçür</strong></div>
                <p>
                  {cloudTotal === null
                    ? 'Bulud məlumatları yoxlanılır...'
                    : cloudTotal > 0
                      ? `Buludda ${cloudCounts?.pillars} istiqamət, ${cloudCounts?.tasks} tapşırıq və ${cloudCounts?.memories} yaddaş qeydi var. Mövcud qeydlər saxlanacaq, yerli məlumatlar ayrıca əlavə ediləcək.`
                      : 'Yerli istiqamətlər, məqsədlər, tapşırıqlar və AI yaddaşı hesaba əlavə ediləcək.'}
                </p>
                <button className="primary-button account-migrate-button" type="button" onClick={() => void migrate()} disabled={busy || cloudTotal === null}>
                  {busy ? <LoaderCircle size={15} className="sync-spinner" /> : <Cloud size={15} />}
                  Yerli məlumatları hesaba köçür
                </button>
              </div>
            )}

            {!migrationAvailable && syncStatus === 'synced' && (
              <p className="account-sync-note"><CheckCircle2 size={14} /> Yerli plan dəyişiklikləri hesabınızla sinxronlaşdırılır.</p>
            )}

            <div className="modal-actions">
              <button className="quiet-button" type="button" onClick={onClose}>Bağla</button>
              <button className="quiet-button" type="button" onClick={() => void signOut()} disabled={busy}>
                <LogOut size={14} /> Hesabdan çıx
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="modal-type-switch" role="group" aria-label="Giriş üsulu">
              <button type="button" className={mode === 'sign-in' ? 'selected' : ''} onClick={() => { setMode('sign-in'); setFormError(''); setFormNotice('') }}>Daxil ol</button>
              <button type="button" className={mode === 'sign-up' ? 'selected' : ''} onClick={() => { setMode('sign-up'); setFormError(''); setFormNotice('') }}>Hesab yarat</button>
            </div>
            <form className="account-form" onSubmit={(event) => void submit(event)}>
              <label className="form-field">
                E-poçt
                <input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
              </label>
              <label className="form-field">
                Şifrə
                <input
                  type="password"
                  autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
                  minLength={6}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </label>
              {formError && <p className="form-error account-message" role="alert">{formError}</p>}
              {formNotice && <p className="account-form-notice" role="status">{formNotice}</p>}
              <div className="modal-actions">
                <button className="quiet-button" type="button" onClick={onClose}>Ləğv et</button>
                <button className="primary-button" type="submit" disabled={busy}>
                  {busy ? <LoaderCircle size={15} className="sync-spinner" /> : <LogIn size={15} />}
                  {mode === 'sign-in' ? 'Daxil ol' : 'Hesab yarat'}
                </button>
              </div>
            </form>
          </>
        ))}
        {migrationError && <p className="form-error account-message" role="alert">{migrationError}</p>}
        <p className="account-local-footnote">İxrac, idxal, bərpa və təmizləmə yerli planla işləməyə davam edir.</p>
      </section>
    </div>
  )
}
