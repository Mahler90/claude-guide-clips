# 지번수첩

지번·도로명·건물명으로 필지를 찾아 대지 정보와 토지이용계획을 확인하는 휴대폰용 웹앱입니다.
서버 없이 정적 파일만으로 동작하고, 필지 정보는 국토교통부 브이월드 오픈API에서 실시간으로 불러옵니다.

## 처음 한 번 할 일

1. [브이월드 인증키 발급](https://www.vworld.kr/dev/v4dv_apikey_s001.do)에서 무료 인증키를 신청합니다.
   - 서비스 URL: 앱 첫 화면에 표시되는 주소(배포된 사이트의 `https://<도메인>`)를 그대로 등록
   - 활용 API: 검색, 2D데이터, 국가중점, WMTS/TMS
2. 앱을 열어 인증키를 넣습니다. 키는 그 휴대폰의 브라우저에만 저장되며 저장소에는 올리지 않습니다.
3. 브라우저 메뉴의 "홈 화면에 추가"로 설치합니다.

항목이 나오지 않으면 설정 → "항목별 연결 점검"에서 어느 조회가 실패하는지 확인할 수 있습니다.

인증키 없이 화면만 보려면 주소 끝에 `?demo`를 붙입니다(가상 데이터).

## 화면 항목과 출처

| 항목 | 브이월드 API |
|---|---|
| 주소·장소 검색 | `req/search` |
| 필지 경계 | `req/data` · `LP_PA_CBND_BUBUN` |
| 지목·면적·소유 구분 | `ned/data/ladfrlList` |
| 지역·지구 지정 | `ned/data/getLandUseAttr` |
| 이용 상황·지형·도로 접면 | `ned/data/getLandCharacteristics` |
| 개별공시지가 | `ned/data/getIndvdLandPriceAttr` |
| 건폐율·용적률 한도 | 국토계획법 시행령 제84조·제85조의 법정 상한(`lib.js`의 `ZONING`) |

참고용 정보입니다. 법적 효력이 있는 토지이용계획확인서를 대신하지 않으며, 건폐율·용적률은 시·군 조례가 더 낮을 수 있습니다.

## 개발

```bash
cd land && npm test          # 계산·해석 함수 테스트
python3 -m http.server 8000  # 저장소 루트에서 실행 후 http://localhost:8000/land/
```

지도는 [Leaflet](https://leafletjs.com) 1.9.4(BSD-2-Clause)를 `vendor/`에 포함해 씁니다.
