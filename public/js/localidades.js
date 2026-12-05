// Separa as entregas por localidade. Quase todo pedido é da mesma cidade e a equipe escreve o
// lugar de jeitos diferentes ("bairro do pim", "Pinho", "Sítio Alegre" com o bairro na rua…),
// então o lugar é procurado primeiro no bairro, depois na rua e por último na referência.
//
// Para ensinar um lugar novo, acrescente uma linha. A ordem daqui é a ordem em que sai no romaneio.
//   nome:   como aparece no título
//   bairro: como escrevem o lugar, sem acento e em minúscula
//   perto:  ruas e pontos de referência que só existem lá
// soBairro: nome comum demais (pessoa, rua, santo) para valer fora do campo bairro.
// qualquerCidade: é um lugar só, mesmo que a equipe marque cidades diferentes no pedido.
const CIDADE_BASE = 'morrinhos';
const SEM_BAIRRO = 'Sítio Alegre · Centro ou sem bairro';
const LOCALIDADES = [
  { nome: SEM_BAIRRO },
  { nome: 'Sítio Alegre · Rua do Ginásio', bairro: /\bginasio\b/, perto: /jonas roberto|\bisnaldo\b/ },
  { nome: 'Sítio Alegre · Pinho', bairro: /\b(pinho|pim)\b/, perto: /farmacia pioneira|rayla lingerie|padre (raimundo )?nonato/ },
  { nome: 'Sítio Alegre · Caucaia', bairro: /\bcaucaia\b/, perto: /antonio claudio/ },
  { nome: 'Sítio Alegre · Minhoca', bairro: /\bminhoca\b/, perto: /comercio do ademir/ },
  { nome: 'Sítio Alegre · Sítios Velhos', bairro: /\bsitios? velhos?\b/ },
  { nome: 'Sítio Alegre · Nova Floresta', bairro: /\bnova floresta\b/, perto: /galpao (da )?ce[cl]ilia/ },
  { nome: 'Sítio Alegre · São João', bairro: /\bsao joao\b/, soBairro: true },
  { nome: 'Pilões', bairro: /\bpiloes\b/ },
  { nome: 'São Luís', bairro: /\bsao lui[sz]\b/ },
  { nome: 'Torres', bairro: /\btorres\b/, soBairro: true },
  { nome: 'Serrote Branco', bairro: /\bserr[eo]te branco\b/ },
  { nome: 'Bom Princípio', bairro: /\bbom principio\b/ },
  { nome: 'Caninana', bairro: /\bcaninana\b/ },
  { nome: 'Olheiros', bairro: /\bolheiros\b/ },
  { nome: 'Curralinhos', bairro: /\bcurralinhos?\b/ },
  { nome: 'Assentamento 1º de Janeiro', bairro: /\bassentamento 1\D{0,3} ?(de )?janeiro\b/ },
  { nome: 'Santa Fé', bairro: /\bsanta fe\b/, soBairro: true, qualquerCidade: true },
];
const LEVAM = 'Adilton e Renatinho levam';
const CONFERIR = 'Conferir o lugar com o cliente';

const simples = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const titulo = (s) => simples(s) && String(s).trim().toLowerCase().replace(/(^|[\s(-])(\p{L})/gu, (t) => t.toUpperCase());
// Texto que não é nome de lugar: vazio, só pontos ou números, ou uma referência ("atrás do…").
const NAO_E_LUGAR = /^[^a-z]*$|^(o|a|atras|perto|prox\w*|vizinh\w|ao lado|de frente|em frente|rua|casa|depois|final|endereco)\b/;

export function localidade(p) {
  const bairro = simples(p.bairro);
  const rua = simples(p.rua);
  const referencia = simples(p.complemento);
  const cidade = simples(p.cidade_nome);
  // Outra cidade não se mistura com a daqui, mesmo com o mesmo nome (fora os lugares qualquerCidade).
  if (cidade !== CIDADE_BASE) {
    const conhecida = LOCALIDADES.find((l) => l.bairro?.test(bairro));
    if (conhecida?.qualquerCidade) return conhecida.nome;
    return `${conhecida?.nome ?? (titulo(p.bairro) || 'Sem bairro')} (${p.cidade_nome ?? 'sem cidade'})`;
  }
  if (/\b(levam?|entregam?)\b/.test(bairro)) return LEVAM;
  const noBairro = LOCALIDADES.find((l) => l.bairro?.test(bairro));
  if (noBairro) return noBairro.nome;
  // Só procura na rua e na referência se o bairro não disser o lugar.
  const soSitioAlegre = /^sitio( alegre\b.*)?$/.test(bairro);
  if (!soSitioAlegre && !NAO_E_LUGAR.test(bairro)) return titulo(p.bairro);
  const achada = LOCALIDADES.find((l) => !l.soBairro && l.bairro?.test(rua))
    ?? LOCALIDADES.find((l) => !l.soBairro && l.bairro?.test(referencia))
    ?? LOCALIDADES.find((l) => l.perto?.test(`${rua} ${referencia}`));
  return achada?.nome ?? (soSitioAlegre ? SEM_BAIRRO : CONFERIR);
}

// Map de localidade → pedidos: primeiro as conhecidas (na ordem de cima), depois as outras em ordem
// alfabética e, no fim, o que não dá para saber. Dentro de cada uma, clientes da mesma rua ficam juntos.
export function porLocalidade(pedidos) {
  const grupos = new Map();
  for (const p of pedidos) {
    const nome = localidade(p);
    const chave = simples(nome);
    if (!grupos.has(chave)) grupos.set(chave, { nome, pedidos: [] });
    grupos.get(chave).pedidos.push(p);
  }
  const posicao = ({ nome }) => {
    if (nome === LEVAM) return 1000;
    if (nome === CONFERIR) return 1001;
    const i = LOCALIDADES.findIndex((l) => nome === l.nome || nome.startsWith(`${l.nome} (`));
    return i < 0 ? 999 : i;
  };
  return new Map([...grupos.values()]
    .sort((a, b) => posicao(a) - posicao(b) || a.nome.localeCompare(b.nome, 'pt-BR'))
    .map((g) => [g.nome, g.pedidos.sort((a, b) => simples(a.rua).localeCompare(simples(b.rua)))]));
}
