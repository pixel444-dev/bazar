import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enderecosDasInterfaces } from '../src/rede.js';

test('QR codes só mostram endereços que os celulares alcançam', () => {
  const v4 = (address, internal = false) => ({ address, family: 'IPv4', internal });
  const interfaces = {
    'vEthernet (WSL (Hyper-V firewall))': [v4('172.27.48.1')],
    'VirtualBox Host-Only Network': [v4('192.168.56.1')],
    Ethernet: [v4('192.168.2.2'), { address: 'fe80::1', family: 'IPv6', internal: false }],
    'Ethernet 2': [v4('169.254.69.64')],
    'Wi-Fi': [v4('192.168.3.111')],
    'Loopback Pseudo-Interface 1': [v4('127.0.0.1', true)],
  };
  assert.deepEqual(enderecosDasInterfaces(interfaces, 3000), [
    'http://192.168.2.2:3000',
    'http://192.168.3.111:3000',
  ]);
  assert.deepEqual(enderecosDasInterfaces({ Ethernet: [v4('192.168.2.2')] }, 80), ['http://192.168.2.2']);
});
