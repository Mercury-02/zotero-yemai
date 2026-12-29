const paths={
 plus:'M12 5v14M5 12h14',x:'M6 6l12 12M18 6 6 18',search:'M17 17l4 4M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z',
 books:'M3 4v16h4V4zM10 4h3v16h-3zM16 5l3-1 3 15-3 1z',chev:'m9 6 6 6-6 6',down:'m6 9 6 6 6-6',
 file:'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h5',doc:'M5 3h9l5 5v13H5zM14 3v6h5M8 12l2 5 2-4 2 4 2-5',edit:'M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M9 15l1-4L19 2l3 3-9 9z',
 help:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM9 9a3 3 0 1 1 4.7 2.5c-1.1.6-1.7.8-1.7 2.5M12 17.5v.1',
 power:'M12 2v10M6 5a9 9 0 1 0 12 0',rail:'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1zM9 4v16',
 check:'m4 12 5 5L20 6',circle:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-13 0 3 3 5-6',
 undo:'M9 5l-6 6 6 6M4 11h10c4 0 7 2 7 8',redo:'M15 5l6 6-6 6m5-6H10c-4 0-7 2-7 8',
 expand:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',min:'M4 9h5V4M15 4v5h5M20 15h-5v5M9 20v-5H4',
 upload:'M12 16V3M7 8l5-5 5 5M3 15v5h18v-5',download:'M12 3v13M7 11l5 5 5-5M3 15v5h18v-5',
 spark:'M10 3c-1 6-2 8-8 9 6 1 7 3 8 9 1-6 2-8 8-9-6-1-7-3-8-9ZM19 2v6M16 5h6M19 17v4M17 19h4',
 copy:'M8 8h13v13H8zM4 16H3V3h13v1',more:'M5 12h.1M12 12h.1M19 12h.1',
 quote:'M4 7h6v6c0 3-2 5-5 5l-.5-2.5C6 15 7 14 7 13H4ZM14 7h6v6c0 3-2 5-5 5l-.5-2.5C16 15 17 14 17 13h-3Z',
 verify:'M13 21H4V3h13v6M8 8h5M8 12h3M8 16h2M13 16l3 3 6-7',arrow:'M5 12h14m-5-5 5 5-5 5',
 alert:'M12 8v5m0 3v.1M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0Z',
 trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',open:'M9 4H4v16h16v-5M14 3h7v7M10 14 21 3',
 link:'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 1 0 7 7l2-2',
 pin:'M12 17v5M6 3h12M8 3l-1 9-3 3v1h16v-1l-3-3-1-9'
}
function ic(name){return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="'+(name==='more'?3.5:1.75)+'"><path d="'+paths[name]+'"/></svg>'}
document.querySelectorAll('[data-ic]').forEach(el=>el.innerHTML=ic(el.dataset.ic))
