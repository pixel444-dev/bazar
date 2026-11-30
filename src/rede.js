import os from 'node:os';

// Adaptadores que existem só dentro do notebook (WSL, Hyper-V, máquinas virtuais, Docker).
// Os celulares nunca alcançam esses endereços, então eles não podem virar QR code.
const ADAPTADOR_VIRTUAL = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|vboxnet|Docker|Loopback/i;

// Endereços IPv4 desta máquina na rede local (o que os celulares devem acessar).
export function enderecosLocais(porta) {
  let interfaces;
  try {
    interfaces = os.networkInterfaces();
  } catch {
    // Alguns adaptadores de rede no Windows fazem o Node falhar aqui; melhor mostrar "sem rede" do que cair.
    return [];
  }
  return enderecosDasInterfaces(interfaces, porta);
}

export function enderecosDasInterfaces(interfaces, porta) {
  return Object.entries(interfaces)
    .filter(([nome]) => !ADAPTADOR_VIRTUAL.test(nome))
    .flatMap(([, lista]) => lista ?? [])
    .filter((i) => i && (i.family === 'IPv4' || i.family === 4) && !i.internal)
    // 169.254.x.x é o endereço que o Windows inventa quando o roteador não respondeu: ninguém chega nele.
    .filter((i) => !i.address.startsWith('169.254.'))
    .map((i) => `http://${i.address}${porta === 80 ? '' : `:${porta}`}`);
}

// Texto do QR code que conecta o celular direto no Wi-Fi.
export function textoWifi(nome, senha) {
  const escapar = (s) => String(s).replace(/([\\;,:"])/g, '\\$1');
  return senha ? `WIFI:T:WPA;S:${escapar(nome)};P:${escapar(senha)};;` : `WIFI:T:nopass;S:${escapar(nome)};;`;
}
