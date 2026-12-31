sudo docker buildx build --platform linux/amd64 -t koosoftware/anything-llm:ragmyai-v1.8.5.17 -f ./docker/Dockerfile .
sudo docker push koosoftware/anything-llm:ragmyai-v1.8.5.17

v1.8.5.17 (1-Jan-2027)
------------------------
- Added purge-session-chats API

v1.8.5.16 (30-Dec-2026)
------------------------
- Added onlyFromContext

v1.8.5.15 (18-Dec-2026)
------------------------
- Added remove-document-files API (files only, no workspace loop)

v1.8.5.14 (14-Dec-2026)
------------------------
- Added get vector-docs API

v1.8.5.13 (26-Nov-2026)
------------------------
- PDF checking before OCR decode to prevent server freezes

v1.8.5.12 (18-Nov-2026)
------------------------
- Let AI knows the filename when ask doc

v1.8.5.11 (04-Nov-2026)
------------------------
- Fix scrapping https://www.dalecityauto.com/ got the server OOM killed: fetch fallback now converts HTML to markdown (htmlToMarkdown) instead of returning raw HTML

v1.8.5.10 (15-Oct-2026)
------------------------
- Fix scrapping https://www.qncor.ca/investors?d8751c07_page=1 will freeze the server

v1.8.5.9 (29-Sep-2026)
-----------------------
- Fix scrapping https://alice-bob.com will freeze the server

v1.8.5.8 (24-Sep-2026)
-----------------------
- Revert Gemini 2.5 Flash not to use reasoning_effort none
- Added max token to Azure OpenAI

v1.8.5.7 (24-Sep-2026)
-----------------------
- Set Gemini 2.5 Flash to use reasoning_effort none

v1.8.5.6 (24-Sep-2026)
-----------------------
- Added max token to Gemini

v1.8.5.5 (23-Sep-2026)
-----------------------
- Fix max token not working in AWS Bedrock Mantle

v1.8.5.4 (28-Aug-2026)
-----------------------
- Fix bedrock mantle path for Gemma 4 31B


v1.8.5.3 (28-Aug-2026)
------------------------
- Added bedrock mantle


v1.8.5.2
-----------
- Remove <thought> from Gemini API using gemma4
- Fix slow chat response when vector count not empty