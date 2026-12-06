const app=require('./app'); const env=require('./config/env');
const server=app.listen(env.port,()=>console.log(`AgriSettleX API listening on http://localhost:${env.port}`));
async function shutdown(signal){
 console.log(`${signal} received; closing API server...`);
 server.close(async()=>{try{await require('./config/db').pool.end();}finally{process.exit(0);}});
 setTimeout(()=>process.exit(1),10000).unref();
}
process.on('SIGTERM',()=>shutdown('SIGTERM')); process.on('SIGINT',()=>shutdown('SIGINT'));
