---
name: radar
description: Roda os especialistas do radar do Resenha (melhorias/otimizações, ideias de features novas, visual/UX) e junta o que trouxeram num resumo para o dono escolher; também registra o que ele aprovou, descartou ou mandou fazer. Use quando o usuário digitar /radar, pedir "ideias novas", "o que dá pra melhorar", "rodada do radar", ou responder sobre itens M#, I#, V#.
---

# Radar do Resenha

Três especialistas (definidos em `.claude/agents/`) que **só investigam e escrevem**, nunca mexem no código:

| Agente | Arquivo que mantém | Códigos |
|---|---|---|
| `radar-melhorias` | `docs/radar/melhorias.md` | M1, M2… |
| `radar-ideias` | `docs/radar/ideias.md` | I1, I2… |
| `radar-visual` | `docs/radar/visual.md` | V1, V2… |

`docs/radar/decisoes.md` guarda o que o dono decidiu, para ninguém sugerir de novo o que ele descartou.

## Argumentos

- vazio ou `tudo`: roda os três.
- `melhorias`, `ideias` ou `visual` (pode combinar): roda só esses.
- Um tema depois (ex.: `ideias rpg`, `visual celular`): passe como foco da rodada.
- `decidir I3 sim, V2 não, M5 depois` (ou o dono falando isso em texto livre): só registra em `decisoes.md`, sem rodar
  ninguém (veja "Registrar decisões").

## Rodar

1. Dispare os agentes pedidos com a ferramenta Agent (`subagent_type` = nome do agente), **em segundo plano e juntos**
   numa mesma mensagem. O prompt de cada um é curto: "Faça uma rodada do radar. Foco: <tema ou 'escolha você,
   girando em relação à rodada anterior'>. Data de hoje: <data>." Não repita as instruções do agente; ele já as tem.
2. Enquanto rodam, diga ao dono em uma linha o que foi disparado. Não fique consultando: você é avisado quando terminam.
3. Quando todos terminarem, leia os Top 3 de cada arquivo e responda ao dono com:
   - um resumo de **no máximo 9 linhas** (os Top 3 de cada área, com código, uma frase e esforço P/M/G);
   - qual **um** item você faria primeiro e por quê;
   - como responder: "diga os códigos que quer (ex.: `faz I3 e V1`, `descarta M2`)".
4. Commit só de `docs/radar/` (nunca outros caminhos), push, sem deploy (são só documentos):
   `git add docs/radar && git commit -m "Radar: rodada de <data> (<áreas>)" && git push`, com a linha de coautoria
   pedida pelo ambiente.

## Registrar decisões

Em `docs/radar/decisoes.md`, uma linha por item, na seção certa (crie as seções se faltarem):

```
## Aprovados (a fazer)
- I3 · <título> — aprovado em AAAA-MM-DD
## Feitos
- V1 · <título> — feito em AAAA-MM-DD (commit abc1234)
## Descartados (não sugerir de novo)
- M2 · <título> — AAAA-MM-DD: <motivo do dono, se disse>
## Depois
- M5 · <título> — AAAA-MM-DD
```

Tire o item do arquivo da área ao movê-lo para "Feitos" ou "Descartados". Quando o dono mandar **fazer** um item,
implemente como qualquer outro pedido (testes, commit, push, deploy pelas regras de sempre) e depois mova para "Feitos"
com o commit.

## Rodar sozinho de tempos em tempos

Se o dono quiser o radar automático, sugira `/loop 1d /radar` (enquanto esta sessão ficar aberta) ou
`/schedule` para uma rotina semanal na nuvem. Não crie agendamento sem ele pedir: cada rodada gasta uso.
