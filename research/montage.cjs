const fs=require('fs'),s=require('../../lacleo-fundraising/node_modules/sharp');
(async()=>{
 const start=Number(process.argv[2]||0);
 const files=fs.readdirSync('research').filter(x=>/^frame-.*jpg$/.test(x)).slice(start,start+36);
 const arr=[];
 for(let i=0;i<files.length;i++){
  const b=await s('research/'+files[i]).resize(230,510).toBuffer();
  arr.push({input:b,left:i%6*230,top:Math.floor(i/6)*540});
  arr.push({input:Buffer.from('<svg width="230" height="30"><rect width="230" height="30" fill="white"/><text x="10" y="22" font-size="20">'+Number(files[i].slice(6,-4))+' seconds</text></svg>'),left:i%6*230,top:Math.floor(i/6)*540+510});
 }
 await s({create:{width:1380,height:Math.ceil(files.length/6)*540,channels:3,background:'white'}}).composite(arr).jpeg().toFile('research/sheet-'+start+'.jpg');
})()
