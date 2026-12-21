// Load math styles with the browser's lazy Markdown view. The renderer remains
// usable in server-side rendering and Node tests without a CSS loader.
import 'katex/dist/katex.min.css';
export { MarkdownRenderer } from './markdown';
