class SseHub {
  constructor() {
    this.clients = new Set(); // { res, role, userId }
    this.heartbeatTimer = setInterval(() => this.pingAll(), 25000);
    if (this.heartbeatTimer.unref) this.heartbeatTimer.unref();
  }

  addClient(req, res, getInitialPayload) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    const client = {
      res,
      role: req.user ? req.user.role : 'controller',
      userId: req.user ? req.user.id : null,
    };
    this.clients.add(client);

    // Send initial connected snapshot immediately
    res.write('retry: 3000\n');
    if (typeof getInitialPayload === 'function') {
      const payload = getInitialPayload(client.role);
      this.sendToClient(client, 'state.updated', payload);
    }

    req.on('close', () => {
      this.clients.delete(client);
    });
  }

  sendToClient(client, eventName, data) {
    try {
      const json = JSON.stringify(data);
      client.res.write(`event: ${eventName}\ndata: ${json}\n\n`);
    } catch {
      this.clients.delete(client);
    }
  }

  broadcast(eventName, payloadOrBuilder) {
    for (const client of Array.from(this.clients)) {
      const data =
        typeof payloadOrBuilder === 'function'
          ? payloadOrBuilder(client.role)
          : payloadOrBuilder;
      this.sendToClient(client, eventName, data);
    }
  }

  pingAll() {
    for (const client of Array.from(this.clients)) {
      try {
        client.res.write(': ping\n\n');
      } catch {
        this.clients.delete(client);
      }
    }
  }

  closeAll() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of Array.from(this.clients)) {
      try {
        client.res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}

module.exports = { SseHub };
