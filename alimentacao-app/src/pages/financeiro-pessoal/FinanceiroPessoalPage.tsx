import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { hasRole } from '../../lib/roles'
import { clearSite, isAdminNoSiteExterno } from '../../lib/sites'
import { Spinner } from '../../components/ui/Spinner'
import { systemUrl } from '../../lib/buildVersion'
import {
  baixarComprovante,
  carregarAuditoria,
  carregarFinanceiroPessoal,
  enviarComprovante,
  removerComprovante,
  salvarFinanceiroPessoal,
  type FpRows,
  type FpState,
} from '../../lib/financeiroPessoal'

type FpMensagem = {
  type?: string
  requestId?: string
  payload?: FpState
  file?: Blob
  name?: string
  entidadeId?: string
  entidade?: 'lancamento' | 'baixa' | 'tarefa'
  on?: boolean
  height?: number
  id?: string
  pagina?: number
  porPagina?: number
  busca?: string
  modelo?: unknown
}

function mensagemDe(e: unknown, padrao: string) {
  const o = e as { message?: string; error?: string } | null
  return (e instanceof Error && e.message) || o?.message || o?.error || padrao
}

/**
 * Controle Financeiro Pessoal — UI em public/sistemas/financeiro-pessoal/ carregada em iframe
 * (modo banco: ?remote=1). Os dados ficam nas tabelas fp_* do Nerites; esta página faz a ponte:
 *   iframe → fp-pronto / fp-persist / fp-file-put / fp-file-get / fp-audit-get / fp-sair / fp-trocar-sistema
 *   página → fp-user / fp-hydrate / fp-persist-ok|erro / fp-file-ok|data|erro / fp-audit-data|erro
 */
export function FinanceiroPessoalPage() {
  const { profile, signOut } = useAuth()
  const navigate = useNavigate()
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [pronto, setPronto] = useState(false)
  const [erroSync, setErroSync] = useState('')
  const neritesAdmin = hasRole(profile, 'admin')
  // Admin e Editor fazem as mesmas operações; só o Admin (do Nerites ou nível "admin"
  // liberado em /admin) vê o menu Auditoria, onde fica tudo o que o Editor fez.
  const admin = neritesAdmin || isAdminNoSiteExterno(profile, 'financeiro-pessoal')
  const nome = profile?.nome || 'Usuário'
  const userId = profile?.id || ''

  const linhas = useRef<FpRows | null>(null) // último estado sincronizado com o banco
  const salvando = useRef(false)
  const pendente = useRef<{ payload: FpState; requestId?: string } | null>(null)
  const hidratou = useRef(false)
  const [crescer, setCrescer] = useState(false)
  const [altura, setAltura] = useState(0)

  /** Diz ao iframe que pedaço dele está visível (menu lateral e janelas acompanham a rolagem). */
  function enviarJanela() {
    const f = frameRef.current
    if (!f) return
    const r = f.getBoundingClientRect()
    const top = Math.max(0, -r.top)
    const h = Math.max(0, Math.min(window.innerHeight, r.bottom) - Math.max(0, r.top))
    postar({ type: 'fp-viewport', top, height: h })
  }

  function postar(msg: Record<string, unknown>) {
    frameRef.current?.contentWindow?.postMessage(msg, window.location.origin)
  }

  function enviarUsuario() {
    postar({ type: 'fp-user', nome, neritesAdmin, admin, userId })
  }

  async function hidratar() {
    if (salvando.current || pendente.current) return
    try {
      const { estado, linhas: l } = await carregarFinanceiroPessoal()
      if (salvando.current || pendente.current) return // chegou um salvamento no meio
      linhas.current = l
      setErroSync('')
      postar({ type: 'fp-hydrate', payload: estado })
    } catch (e) {
      setErroSync(mensagemDe(e, 'Falha ao carregar os dados do banco.'))
    } finally {
      if (!hidratou.current) {
        hidratou.current = true
        setPronto(true)
      }
    }
  }

  async function processarFila() {
    if (salvando.current) return
    const item = pendente.current
    if (!item) return
    pendente.current = null
    salvando.current = true
    let falhou = false
    try {
      if (!linhas.current) throw new Error('Os dados ainda não foram carregados do banco.')
      linhas.current = await salvarFinanceiroPessoal(linhas.current, item.payload)
      setErroSync('')
      postar({ type: 'fp-persist-ok', requestId: item.requestId })
    } catch (e) {
      falhou = true
      const msg = mensagemDe(e, 'Falha ao salvar no banco.')
      console.error('[financeiro-pessoal] persist', e)
      setErroSync(msg)
      postar({ type: 'fp-persist-erro', requestId: item.requestId, erro: msg })
    } finally {
      salvando.current = false
    }
    if (falhou) {
      // Recarrega do banco para a tela mostrar o que realmente ficou salvo
      pendente.current = null
      void hidratar()
      return
    }
    if (pendente.current) void processarFila()
  }

  useEffect(() => {
    async function aoMensagem(ev: MessageEvent) {
      if (ev.origin !== window.location.origin) return
      if (ev.source !== frameRef.current?.contentWindow) return
      const dados = (ev.data ?? {}) as FpMensagem

      if (dados.type === 'fp-pronto') {
        enviarUsuario()
        void hidratar()
        return
      }
      if (dados.type === 'fp-grow') {
        // No computador o iframe cresce até a altura do conteúdo: a página de fora rola
        // e o print de página inteira do navegador pega tudo.
        setCrescer(!!dados.on)
        if (dados.on && dados.height) setAltura(Math.ceil(dados.height))
        window.requestAnimationFrame(enviarJanela)
        return
      }
      if (dados.type === 'fp-top') {
        const r = frameRef.current?.getBoundingClientRect()
        if (r && r.top < 0) window.scrollTo({ top: window.scrollY + r.top })
        return
      }
      if (dados.type === 'fp-sair') {
        void signOut()
        return
      }
      if (dados.type === 'fp-trocar-sistema') {
        clearSite()
        navigate('/login')
        return
      }
      if (dados.type === 'fp-persist' && dados.payload) {
        if (!userId) {
          postar({ type: 'fp-persist-erro', requestId: dados.requestId, erro: 'Sessão expirada. Entre de novo.' })
          return
        }
        // Só o estado mais recente importa: substitui o que estiver esperando na fila
        pendente.current = { payload: dados.payload, requestId: dados.requestId }
        void processarFila()
        return
      }
      if (dados.type === 'fp-file-put' && dados.file && dados.requestId && dados.entidadeId) {
        try {
          const id = await enviarComprovante(
            dados.file,
            dados.name || 'comprovante',
            dados.entidadeId,
            dados.entidade === 'baixa' || dados.entidade === 'tarefa' ? dados.entidade : 'lancamento',
          )
          postar({ type: 'fp-file-ok', requestId: dados.requestId, id })
        } catch (e) {
          postar({ type: 'fp-file-erro', requestId: dados.requestId, erro: mensagemDe(e, 'Falha no envio do comprovante.') })
        }
        return
      }
      if (dados.type === 'fp-file-del' && dados.id && dados.requestId) {
        try {
          await removerComprovante(dados.id)
          postar({ type: 'fp-file-ok', requestId: dados.requestId, id: dados.id })
        } catch (e) {
          postar({ type: 'fp-file-erro', requestId: dados.requestId, erro: mensagemDe(e, 'Falha ao remover o comprovante.') })
        }
        return
      }
      if (dados.type === 'fp-audit-get' && dados.requestId) {
        if (!admin) {
          postar({ type: 'fp-audit-erro', requestId: dados.requestId, erro: 'Só o Admin vê a auditoria.' })
          return
        }
        try {
          const r = await carregarAuditoria({
            pagina: Number(dados.pagina) || 1,
            porPagina: Math.min(100, Number(dados.porPagina) || 20),
            busca: dados.busca,
          })
          postar({ type: 'fp-audit-data', requestId: dados.requestId, ...r })
        } catch (e) {
          postar({ type: 'fp-audit-erro', requestId: dados.requestId, erro: mensagemDe(e, 'Falha ao carregar a auditoria.') })
        }
        return
      }
      if (dados.type === 'fp-report-build' && dados.requestId && dados.modelo) {
        // Relatório Integrado: busca os comprovantes originais e monta o PDF A4 único.
        const requestId = dados.requestId
        try {
          const { gerarRelatorioIntegrado } = await import('../../lib/fpRelatorioIntegrado')
          const r = await gerarRelatorioIntegrado(dados.modelo as Parameters<typeof gerarRelatorioIntegrado>[0], {
            emissor: nome,
            progresso: (texto) => postar({ type: 'fp-report-progress', requestId, texto }),
          })
          postar({ type: 'fp-report-ready', requestId, ...r })
        } catch (e) {
          console.error('[financeiro-pessoal] relatório integrado', e)
          postar({ type: 'fp-report-erro', requestId, erro: mensagemDe(e, 'Falha ao gerar o relatório integrado.') })
        }
        return
      }
      if (dados.type === 'fp-file-get' && dados.id && dados.requestId) {
        try {
          const arq = await baixarComprovante(dados.id)
          postar({ type: 'fp-file-data', requestId: dados.requestId, blob: arq.blob, name: arq.nome, mime: arq.mime, size: arq.tamanho })
        } catch (e) {
          postar({ type: 'fp-file-erro', requestId: dados.requestId, erro: mensagemDe(e, 'Falha ao baixar o comprovante.') })
        }
      }
    }
    window.addEventListener('message', aoMensagem)
    enviarUsuario()
    return () => window.removeEventListener('message', aoMensagem)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nome, neritesAdmin, admin, userId, navigate, signOut])

  useEffect(() => {
    if (!crescer) return
    enviarJanela()
    window.addEventListener('scroll', enviarJanela, { passive: true })
    window.addEventListener('resize', enviarJanela)
    return () => {
      window.removeEventListener('scroll', enviarJanela)
      window.removeEventListener('resize', enviarJanela)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crescer, altura])

  // Ao voltar para a aba, busca o que outras pessoas lançaram (sem atropelar salvamento em andamento)
  useEffect(() => {
    if (!pronto) return
    const sincronizar = () => {
      if (document.visibilityState === 'visible') void hidratar()
    }
    window.addEventListener('focus', sincronizar)
    document.addEventListener('visibilitychange', sincronizar)
    return () => {
      window.removeEventListener('focus', sincronizar)
      document.removeEventListener('visibilitychange', sincronizar)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pronto])

  return (
    <div className={`mr-demo mr-demo--fp${crescer ? ' is-grow' : ''}`}>
      <div className="mr-demo-stage">
        {!pronto ? (
          <div className="mr-demo-loading" aria-live="polite">
            <Spinner size={36} />
            Carregando controle financeiro…
          </div>
        ) : null}
        {erroSync && pronto ? (
          <div
            role="alert"
            style={{
              position: 'fixed', right: 16, bottom: 16, zIndex: 30, maxWidth: 420,
              background: '#fdeceb', color: '#a3241d', border: '1px solid #f3c4c0', borderRadius: 8,
              padding: '10px 36px 10px 12px', fontSize: 13, lineHeight: 1.45, boxShadow: '0 6px 20px rgba(0,0,0,.12)',
            }}
          >
            {erroSync}
            <button
              type="button"
              aria-label="Fechar aviso"
              onClick={() => setErroSync('')}
              style={{ position: 'absolute', top: 6, right: 8, border: 0, background: 'none', color: 'inherit', fontSize: 16, cursor: 'pointer' }}
            >
              ×
            </button>
          </div>
        ) : null}
        <iframe
          ref={frameRef}
          className={`mr-demo-frame${pronto ? ' is-ready' : ''}`}
          title="Controle Financeiro Pessoal"
          allow="fullscreen"
          src={systemUrl('/sistemas/financeiro-pessoal/index.html', { remote: '1' })}
          style={crescer && altura ? { height: altura } : undefined}
          onLoad={() => window.setTimeout(() => setPronto(true), 8000)}
        />
      </div>
    </div>
  )
}
