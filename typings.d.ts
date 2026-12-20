declare module '*.module.less' {
  const classes: Record<string, string>;
  export = classes;
}

declare module '*.less'
declare module '*.svg' {
  const src: string;
  export default src;
}
declare module '*.png' {
  const src: string;
  export default src;
}

declare module 'koa' {
  const Koa: any;
  export default Koa;
  export type Context = any;
  export type Next = () => Promise<any>;
}

declare module 'koa-router' {
  const Router: any;
  export default Router;
}

declare module 'koa-static' {
  const staticHost: any;
  export default staticHost;
}

declare module 'koa-bodyparser' {
  const bodyParser: any;
  export default bodyParser;
}

declare module 'koa-compress' {
  const compress: any;
  export default compress;
}

declare module 'md5' {
  const md5: (input: string | Buffer) => string;
  export default md5;
}

declare module 'pinyinlite' {
  const pinyin: (input: string) => string[][];
  export default pinyin;
}

declare module 'lodash.debounce' {
  const debounce: <T extends (...args: any[]) => any>(fn: T, wait?: number) => T & { cancel?: () => void };
  export default debounce;
}

declare module 'react-confirm' {
  export function createConfirmation(component: any, unmountDelay?: number): (props?: any) => Promise<any>;
}

declare module 'react-transition-group' {
  export const CSSTransition: any;
}
