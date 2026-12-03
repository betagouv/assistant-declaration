export default function slugifyMock(input) {
  return input.toLowerCase().replace(/\s+/g, '-');
}
