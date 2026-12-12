import { initBotId } from 'botid/client/core';

initBotId({
  protect: [
    { path: '/carrito', method: 'POST' },
    { path: '/checkout', method: 'POST' },
    { path: '/productos/*', method: 'POST' },
  ],
});
