import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import { api, type AssistantConversation, type AssistantMessage } from '../api'
import { ProgressHeader } from '../components/ProgressHeader'

export function Assistant() {
  const [conversations, setConversations] = useState<AssistantConversation[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [historyVisible, setHistoryVisible] = useState(true)
  const [status, setStatus] = useState<{ provider: string; endpoint: string; model: string; configured: boolean } | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const messagesPane = useRef<HTMLDivElement>(null)

  const loadConversation = useCallback(async (id: string) => {
    const result = await api.assistantConversation(id)
    setConversationId(id)
    setMessages(result.messages)
  }, [])

  const loadHistory = useCallback(async (selectLatest = false) => {
    const rows = await api.assistantConversations()
    setConversations(rows)
    if (selectLatest && rows.length) await loadConversation(rows[0].id)
  }, [loadConversation])

  useEffect(() => {
    void Promise.all([loadHistory(true), api.assistantStatus().then(setStatus)]).catch((e) => {
      setError(e instanceof Error ? e.message : 'Could not load assistant.')
    })
  }, [loadHistory])

  useEffect(() => {
    const pane = messagesPane.current
    if (pane) pane.scrollTo({ top: pane.scrollHeight, behavior: 'smooth' })
  }, [messages, busy])

  function startNew() {
    setConversationId(null)
    setMessages([])
    setDraft('')
    setError('')
  }

  async function send(event?: FormEvent) {
    event?.preventDefault()
    const content = draft.trim()
    if (!content || busy) return
    setBusy(true)
    setError('')
    setDraft('')
    const optimistic: AssistantMessage = {
      id: `local-${Date.now()}`,
      conversation_id: conversationId ?? '',
      role: 'user',
      content,
      created_at: new Date().toISOString(),
    }
    setMessages((old) => [...old, optimistic])
    try {
      const result = await api.assistantChat(content, conversationId ?? undefined)
      setConversationId(result.conversation.id)
      setMessages((old) => [
        ...old.filter((item) => item.id !== optimistic.id),
        result.user_message,
        result.assistant_message,
      ])
      await loadHistory()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'AI provider request failed.')
      if (conversationId) {
        try { await loadConversation(conversationId) } catch { /* keep the unsent question visible */ }
      } else {
        try { await loadHistory(true) } catch { /* history will be available on refresh */ }
      }
    } finally {
      setBusy(false)
    }
  }

  async function removeConversation(id: string) {
    if (!window.confirm('Delete this chat and its saved messages?')) return
    try {
      await api.deleteAssistantConversation(id)
      const remaining = conversations.filter((item) => item.id !== id)
      setConversations(remaining)
      if (conversationId === id) {
        setConversationId(null)
        setMessages([])
        if (remaining[0]) await loadConversation(remaining[0].id)
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not delete chat.') }
  }

  return (
    <div className="assistant-page w-full">
      <ProgressHeader />
      <div className={`assistant-chat-layout grid h-[calc(100dvh-82px)] min-h-[500px] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#101117] ${historyVisible ? 'assistant-with-history lg:grid-cols-[230px_minmax(0,1fr)]' : 'assistant-no-history lg:grid-cols-1'}`}>
        {historyVisible && <aside className="min-h-0 overflow-hidden border-b border-white/[0.07] p-4 lg:border-b-0 lg:border-r">
          <button onClick={startNew} className="btn btn-primary w-full">+ New chat</button>
          <p className="mb-2 mt-5 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-500">Full chat history</p>
          <div className="max-h-[calc(100%-105px)] space-y-1 overflow-y-auto pr-1">
            {conversations.map((item) => <div key={item.id} className={`group flex items-start gap-1 rounded-lg ${conversationId === item.id ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'}`}>
              <button onClick={() => { setError(''); void loadConversation(item.id).catch((e) => setError(e.message)) }} className="min-w-0 flex-1 px-3 py-2 text-left">
                <span className="block truncate text-xs text-zinc-200">{item.title}</span>
                <span className="mt-1 block text-[10px] text-zinc-600">{new Date(item.updated_at).toLocaleString()}</span>
              </button>
              <button title="Delete chat" aria-label={`Delete ${item.title}`} onClick={() => void removeConversation(item.id)} className="px-2 py-2 text-xs text-zinc-600 hover:text-red-300">×</button>
            </div>)}
            {!conversations.length && <p className="px-2 py-3 text-xs text-zinc-600">Abhi chat history nahi hai.</p>}
          </div>
        </aside>}

        <section className="flex min-h-0 min-w-0 flex-col overflow-hidden">
          <div className="flex min-h-[58px] items-center justify-between border-b border-white/[0.07] px-4 py-2.5 md:px-5">
            <div className="flex min-w-0 items-center gap-2.5"><span className={`size-2 shrink-0 rounded-full ${status?.configured ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,.65)]' : 'bg-amber-400'}`} /><div className="min-w-0"><p className="truncate text-sm font-semibold">App assistant</p><p className="hidden truncate text-[10px] text-zinc-600 sm:block">App guide · live status · saved history</p></div></div>
            <div className="ml-3 flex shrink-0 items-center gap-2"><button onClick={() => setHistoryVisible((visible) => !visible)} aria-label={historyVisible ? 'Hide chat history sidebar' : 'Show chat history sidebar'} title={historyVisible ? 'Hide chat history' : 'Show chat history'} className="rounded-lg border border-white/[0.08] px-2.5 py-1.5 text-[10px] font-semibold text-zinc-400 hover:border-violet-400/30 hover:text-white">{historyVisible ? 'Hide chats' : 'Show chats'}</button>{error && <span className="hidden max-w-[380px] truncate text-[10px] text-red-300 sm:inline" role="status">{error}</span>}{status?.model && <span className={`max-w-40 truncate rounded-full border px-2.5 py-1 font-mono text-[9px] ${status.configured ? 'border-emerald-400/15 bg-emerald-400/[0.04] text-emerald-300' : 'border-amber-400/15 text-amber-300'}`}>{status.provider} · {status.model}</span>}</div>
          </div>

          <div ref={messagesPane} aria-live="polite" className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 md:p-6">
            {!status?.configured && <div className="mx-auto max-w-xl rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-4 text-center text-xs leading-5 text-amber-100/80">
              Selected AI provider setup karo: <Link to="/settings" className="font-semibold text-amber-200 underline">Workspace settings</Link> mein model, endpoint aur required key configure karo.
            </div>}
            {error && <p role="alert" className="mx-auto max-w-3xl rounded-lg border border-red-400/15 bg-red-400/[0.04] px-3 py-2 text-xs text-red-200 sm:hidden">{error}</p>}
            {!messages.length && <div className="mx-auto mt-10 max-w-2xl text-center">
              <p className="font-display text-3xl text-zinc-100">App ke baare mein kuch bhi poochho</p>
              <p className="mt-2 text-sm text-zinc-500">Main pages/features samjha sakta hoon aur current jobs, connected accounts, publishing status aur settings dekh sakta hoon.</p>
              <div className="mt-6 grid gap-2 text-left sm:grid-cols-2">
                {['Mere failed jobs ka status kya hai?', 'Naya video clip kaise banaun?', 'YouTube ka account kahan add karna hai?', 'AI provider aur model kahan set hoga?'].map((question) => <button key={question} onClick={() => setDraft(question)} className="rounded-xl border border-white/[0.08] p-3 text-xs text-zinc-400 hover:border-violet-400/30 hover:text-zinc-200">{question}</button>)}
              </div>
            </div>}
            {messages.map((message) => <article key={message.id} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[92%] rounded-2xl px-4 py-3 text-sm leading-6 md:max-w-[82%] ${message.role === 'user' ? 'bg-violet-600/20 text-violet-50' : 'border border-white/[0.07] bg-black/20 text-zinc-200'}`}>
                <p className="mb-1 text-[9px] font-bold uppercase tracking-wider text-zinc-500">{message.role === 'user' ? 'You' : 'StomstunnerStudio assistant'}</p>
                <p className="whitespace-pre-wrap break-words">{message.content}</p>
                <time className="mt-2 block text-right text-[9px] text-zinc-600">{new Date(message.created_at).toLocaleString()}</time>
              </div>
            </article>)}
            {busy && <div className="max-w-[82%] rounded-2xl border border-white/[0.07] bg-black/20 px-4 py-3 text-sm text-zinc-500">{status?.provider || 'AI provider'} se jawab aa raha hai…</div>}
          </div>

          <form onSubmit={(e) => void send(e)} className="assistant-composer shrink-0 border-t border-white/[0.07] p-3 md:p-4">
            <div className="flex items-end gap-2 rounded-xl border border-white/10 bg-black/25 p-2 focus-within:border-violet-400/40">
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }} rows={2} maxLength={20000} placeholder="App ke feature, current status ya setting ke baare mein poochho…" className="max-h-40 min-h-12 flex-1 resize-y bg-transparent px-2 py-1 text-sm text-white outline-none placeholder:text-zinc-600" />
              <button disabled={!draft.trim() || busy || !status?.configured} className="btn btn-primary mb-0.5">{busy ? '…' : 'Send'}</button>
            </div>
            <p className="mt-2 text-[10px] text-zinc-600">Enter send karta hai · Shift+Enter new line · Conversation local database mein save hoti hai.</p>
          </form>
        </section>
      </div>
    </div>
  )
}
