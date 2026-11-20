/**
 * A picture the page imports: the bundler copies the file into `gui/dist`,
 * and the import is the address the page serves it at, which the page's
 * policy allows (`img-src 'self'`).
 */
declare module "*.svg" {
  const address: string;
  export default address;
}
