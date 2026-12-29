// The panel's key arrives once as ?t= and is then remembered on this device. Without it nothing else starts.
if (qs.get('t')) {
  localStorage.setItem('panelToken', qs.get('t'));
  if (!PHONE || navigator.standalone)
    history.replaceState(null, '', location.pathname + location.hash);
}
const token = localStorage.getItem('panelToken');
if (!token) {
  $('gate').classList.add('show');
  window.__panelUp = true;
  return; // out of the one function that holds all scripts, see webpage.py
}
