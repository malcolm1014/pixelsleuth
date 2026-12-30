/* Writes the news industry's standard "made with AI" label (IPTC DigitalSourceType, in XMP) into a JPEG or PNG.
   kind: 'made' or 'edited'. Anyone can remove a label like this, so it informs people and doesn't lock anything. */
{
  XR.labelAI = (d, kind = 'made') => {
    const src = kind === 'edited' ? 'compositeWithTrainedAlgorithmicMedia' : 'trainedAlgorithmicMedia', by = kind === 'edited' ? 'Edited with AI' : 'Made with AI';
    const xmp = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/${src}" photoshop:Credit="${by}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`, t = new TextEncoder();
    if (d[0] === 0xff && d[1] === 0xd8) { const b = t.encode('http://ns.adobe.com/xap/1.0/\0' + xmp), at = d[2] === 0xff && d[3] === 0xe0 ? 4 + XR.u16be(d, 4) : 2, n = b.length + 2; return XR.concat([d.subarray(0, at), new Uint8Array([0xff, 0xe1, n >> 8, n & 255]), b, d.subarray(at)]); }
    if (XR.startsWith(d, '\x89PNG\r\n\x1a\n')) { const b = t.encode('iTXtXML:com.adobe.xmp\0\0\0\0\0' + xmp), four = v => new Uint8Array([v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255]); return XR.concat([d.subarray(0, 33), four(b.length - 4), b, four(XR.crc32(b) >>> 0), d.subarray(33)]); }
    throw Error('Only JPEG and PNG pictures can be labelled');
  };
}
