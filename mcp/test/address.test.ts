import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addressOf, gatewayIn, placeOf } from '../src/address.ts';
import { senderOf } from '../src/login-limit.ts';

test('the address is the last one of the proxy, or else the connection\'s', () => {
	assert.equal(addressOf(undefined, '::ffff:192.168.1.20'), '192.168.1.20');
	assert.equal(addressOf('1.2.3.4, 203.0.113.9', '172.18.0.2'), '203.0.113.9');
	assert.equal(addressOf(['1.2.3.4', '203.0.113.9'], '172.18.0.2'), '203.0.113.9');
	assert.equal(addressOf('2001:DB8::1', '172.18.0.2'), '2001:db8::1');
	assert.equal(addressOf('fe80::1%eth0', '172.18.0.2'), 'fe80::1');
});

test('what is no address is not taken from the header', () => {
	assert.equal(addressOf('<b>home</b>', '172.18.0.2'), '172.18.0.2');
	assert.equal(addressOf('203.0.113.9, unknown', '172.18.0.2'), '172.18.0.2');
	assert.equal(addressOf(undefined, undefined), '');
});

test('the gateway comes out of the table of routes', () => {
	const head = 'Iface\tDestination\tGateway \tFlags\n';
	assert.equal(gatewayIn(`${head}eth0\t00000000\t010011AC\t0003\neth0\t000011AC\t00000000\t0001\n`), '172.17.0.1');
	assert.equal(gatewayIn(`${head}eth0\t000011AC\t00000000\t0001\n`), null);
	assert.equal(gatewayIn(''), null);
});

test('Docker\'s address is not shown as if it were the agent\'s', () => {
	assert.equal(placeOf('172.17.0.1', '172.17.0.1'), 'an address that Docker hides');
	assert.equal(placeOf('172.17.0.1', null), '172.17.0.1');
	assert.equal(placeOf('127.0.0.1', null), 'this computer');
	assert.equal(placeOf('', null), 'an unknown address');
});

test('wrong passwords still count by address, an IPv6 one by its block', () => {
	assert.equal(senderOf(undefined, '::ffff:10.0.0.5'), '10.0.0.5');
	assert.equal(senderOf('2001:db8:1:2:3:4:5:6', 'x'), '2001:db8:1:2::/64');
	assert.equal(senderOf('2001:db8::7', 'x'), '2001:db8:0:0::/64');
});
