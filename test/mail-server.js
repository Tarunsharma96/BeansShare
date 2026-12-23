import net from 'node:net';

/** A pretend mail server that keeps what it's sent in `messages`. It refuses addresses starting with "refused". */
export async function startMailServer(port = 0) {
  const messages = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let to = [];
    let inData = false;
    const say = (line) => socket.write(`${line}\r\n`);
    socket.on('error', () => {});
    socket.on('data', (data) => {
      buffer += data;
      for (;;) {
        const end = inData ? '\r\n.\r\n' : '\r\n';
        const at = buffer.indexOf(end);
        if (at < 0) return;
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + end.length);
        if (inData) {
          messages.push({ to, text: line });
          [to, inData] = [[], false];
          say('250 OK');
        } else if (/^EHLO/i.test(line)) say('250-localhost\r\n250 AUTH PLAIN');
        else if (/^AUTH PLAIN/i.test(line)) say(Buffer.from(line.split(' ')[2], 'base64').toString().endsWith('\0mail-test') ? '235 OK' : '535 No');
        else if (/^RCPT TO:<refused/i.test(line)) say('550 No such person');
        else if (/^RCPT/i.test(line)) (to.push(line.match(/<(.*?)>/)[1]), say('250 OK'));
        else if (/^RSET/i.test(line)) ((to = []), say('250 OK'));
        else if (/^DATA/i.test(line)) ((inData = true), say('354 Go'));
        else if (/^QUIT/i.test(line)) (say('221 Bye'), socket.end());
        else say('250 OK');
      }
    });
    say('220 localhost');
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { messages, port: server.address().port, close: () => server.close() };
}
