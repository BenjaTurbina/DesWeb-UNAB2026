// Actualiza los certificados de las conexiones gRPC sin cortar las llamadas en curso.
export class RotatingCertificates {
  constructor(identity) {
    this.identity=identity;this.current=identity.tls();this.caListeners=new Set();this.identityListeners=new Set();
    this.timer=setInterval(()=>{try {this.refresh();} catch { /* La autenticación de cada RPC rechaza identidades vencidas o revocadas. */ }},1000);this.timer.unref();
  }
  refresh() {
    const current=this.identity.tls();if(current.kid===this.current.kid) return;
    this.current=current;
    for(const listener of this.caListeners) listener({caCertificate:current.ca});
    for(const listener of this.identityListeners) listener({certificate:current.cert,privateKey:current.key});
  }
  addCaCertificateListener(listener) {this.caListeners.add(listener);queueMicrotask(()=>{if(this.caListeners.has(listener)) listener({caCertificate:this.current.ca});});}
  removeCaCertificateListener(listener) {this.caListeners.delete(listener);}
  addIdentityCertificateListener(listener) {this.identityListeners.add(listener);queueMicrotask(()=>{if(this.identityListeners.has(listener)) listener({certificate:this.current.cert,privateKey:this.current.key});});}
  removeIdentityCertificateListener(listener) {this.identityListeners.delete(listener);}
  close() {clearInterval(this.timer);this.caListeners.clear();this.identityListeners.clear();}
}
