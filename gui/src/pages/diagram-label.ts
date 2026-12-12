// Maple Mono CN advances by 0.6em per cell, including the single-cell ellipsis
function cells(char:string){
 return /[\p{Script=Han}\u3000-\u30ff\uac00-\ud7af\uff01-\uff60\uffe0-\uffe6\p{Extended_Pictographic}]/u.test(char)?2:1
}

export function labelWidthPx(value:string,fontSize:number){
 return Array.from(value).reduce((count,char)=>count+cells(char),0)*.6*fontSize
}

export function overviewLabel(value:string,width:number,fontSize:number){
 const chars=Array.from(value)
 let remaining=Math.floor(width/(.6*fontSize))
 for(let i=0;i<chars.length;i++){
  const size=cells(chars[i])
  if(remaining<size)return chars.slice(0,remaining===0?Math.max(0,i-1):i).join('')+'…'
  remaining-=size
 }
 return value
}
