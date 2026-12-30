const paths = {
  back: 'M5 8.5 12 15.5 19 8.5',
  audio: 'M3 9h4l5-4v14l-5-4H3z M16 9a4.5 4.5 0 0 1 0 6 M19 6a9 9 0 0 1 0 12',
  silent: 'M3 9h4l5-4v14l-5-4H3z M16 9.5l5 5m0-5-5 5',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  shrink: 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5',
  pause: 'M8.5 5.5v13m7-13v13',
  cup: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H3q0 6 5 6m9-6h4q0 6-5 6m-4 2v5m-4 1h8',
  kit: 'M8 3Q12 8 16 3l4 2 3 5-4 2-1-2v11H6V10l-1 2-4-2 3-5Z',
};
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'fb-icon fb-icon-' + name);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
