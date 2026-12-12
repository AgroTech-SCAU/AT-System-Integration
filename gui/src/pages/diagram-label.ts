// SVG labels need a width budget in diagram units, including the disclosure and ports
export function overviewLabel(value:string,width:number,fontSize:number){
 const chars=Array.from(value)
 let remaining=width/fontSize
 for(let i=0;i<chars.length;i++){
  remaining -= /[a-z0-9 ._:-]/.test(chars[i]) ? .62 : /[A-Z]/.test(chars[i]) ? .8 : 1
  if(remaining<0)return chars.slice(0,Math.max(0,i-1)).join('')+'…'
 }
 return value
}
