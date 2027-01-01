/** Stands in for nas/paste.js, which needs noVNC: only its bar, for agents-live.js. */
const bar = document.createElement('div');
bar.id = 'paste';
bar.innerHTML = '<div class="row"></div>';
document.body.append(bar);
