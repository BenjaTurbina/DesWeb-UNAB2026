// Cada proceso recibe sus integraciones. Las claves privadas de otros dominios no se heredan.
const consumers={
  MONGODB_URI:['storage'],RESEND_API_KEY:['clients','billing'],INTEGRATION_ENCRYPTION_KEY:['clients','payments'],GEOAPIFY_API_KEY:['clients'],
  SMTP_USER:['clients','billing'],SMTP_APP_PASSWORD:['clients','billing'],
  HTTPS_CERT_FILE:['entry'],HTTPS_KEY_FILE:['entry'],DATA_ENCRYPTION_KEY_FILE:['storage'],
  EMAIL_SERVICE_TOKEN:['clients'],PAYMENT_SERVICE_TOKEN:['payments'],RECEIPT_SERVICE_TOKEN:['billing'],
  PAYMENT_ADAPTER_TOKEN:['payments'],RECEIPT_ADAPTER_TOKEN:['billing'],GEOCODING_ADAPTER_TOKEN:['orders'],
  EMAIL_VALIDATION_ADAPTER_TOKEN:['clients'],EMAIL_VERIFIER_ADAPTER_TOKEN:['clients'],EMAIL_ADAPTER_TOKEN:['clients']
};
export function systemEnvironment(name,source) {
  const env={...source,SANDWICH_SYSTEM_NAME:name};
  for(const key of Object.keys(env)) {
    if(consumers[key] && !consumers[key].includes(name)) delete env[key];
    else if(/_(?:TOKEN|SECRET|PASSWORD|KEY)$/i.test(key) && !consumers[key]) delete env[key];
    else if(/^(PAYMENT_|WEBPAY_)/.test(key) && name!=='payments' && !(name==='clients' && key==='PAYMENT_PROVIDER')) delete env[key];
    else if(/^RECEIPT_/.test(key) && name!=='billing') delete env[key];
    else if(/^(EMAIL_|RESEND_|SMTP_|ACCOUNT_EMAIL_)/.test(key) && !['clients','billing'].includes(name)) delete env[key];
    else if(key==='GEOCODING_PROVIDER' && !['clients','orders'].includes(name)) delete env[key];
    else if(/^GEOCODING_/.test(key) && key!=='GEOCODING_PROVIDER' && name!=='orders') delete env[key];
    else if(/^GEOAPIFY_/.test(key) && name!=='clients') delete env[key];
  }
  return env;
}
export function childExecArguments(args) {
  const result=[];
  for(let index=0;index<args.length;index++) {
    if(/^--env-file(?:-if-exists)?=/.test(args[index])) continue;
    if(/^--env-file(?:-if-exists)?$/.test(args[index])) {index++;continue;}
    result.push(args[index]);
  }
  return result;
}
