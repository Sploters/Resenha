# Resenha Next: o que falta para substituir o app atual

Plano aceito em 13/12 (issue #268). Feito até aqui: N0 (base nativa, #268), N1a a N1e (entrar, servidores e canais,
conversas e amigos, chat, histórico no PC: #270, #281, #283, #286, #289, #291, #293), #275, #285 e #297.

Cada etapa é um PR e uma pré-release `next-v*` pelo caminho normal (workflow "Resenha Next", publicar=true).
Horas: trabalho de programação, fora a espera do CI. Voz, vídeo e transmissão são testados só no CI.

| # | Etapa | O que cobre | Horas |
|---|-------|-------------|-------|
| 1 | #297 | Abrir sem internet e histórico do PC cifrado (#401, #402) | 1 |
| 2 | Resto do chat | Itens a/b/c da #288 (QA do #292) e GIF/WebP animados | 5 |
| 3a | Voz básica | Entrar e sair da sala, microfone e alto-falante, mudo e surdo, quem está falando, reconectar (a partir de `spikes/voz`) | 14 |
| 3b | Voz completa | Escolher os aparelhos de som, aperte para falar com tecla global, volume por pessoa, supressão de ruído | 10 |
| 4 | Avisos | Notificação do Windows para menção e DM, contador na bandeja e na barra de tarefas, som, Não perturbe | 6 |
| 5 | Configurações | Perfil, aparência e tema (inclui #256), notificações, voz padrão, teclas, iniciar com o Windows | 8 |
| 6 | Transmissão de tela | Capturar tela ou janela, codificar e mandar pelo SFU, assistir à dos outros | 20 |
| 7 | Clipes | Gravação contínua dos últimos segundos, salvar com tecla, enviar e ver | 16 |
| 8 | O resto | Painel por cima do jogo e miniatura (#249), status de jogo, links resenha.io abrindo no app, troca do app atual pelo Next | 18 |

Total: 98 h.

Por que esta ordem: a escolha dos aparelhos de som fica na voz (3b), então Configurações não precisa vir antes; a #256
é da barra do topo do Next e entra em Configurações; a #249 depende da transmissão e entra na etapa 8.

Dependem do dono (fora das horas, cerca de 3 h dele, no fim das etapas 3, 6 e 7): os testes num PC com tela e mouse
(#296 #260 #258 #254 #253 #247 #243 #238 #162 #148 #147 #146 #145 e os da #288), voz com outra pessoa de verdade,
transmissão e clipe num jogo real.
